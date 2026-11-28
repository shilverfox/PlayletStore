package com.boilerplate

import org.foundation.session.FoundationSessionPackage
import org.foundation.session.FoundationSessionHost
import org.foundation.session.SessionHostConfiguration
import org.foundation.session.SessionModuleStoragePort
import org.foundation.boot.FoundationBootPackage
import org.foundation.boot.FoundationBootHost
import org.foundation.boot.BootHostConfiguration
import org.foundation.appstore.FoundationAppStorePackage
import org.foundation.permissions.FoundationPermissionsPackage
import org.foundation.permissions.FoundationPermissionBroker
import org.foundation.permissions.PermissionsHostConfiguration
import org.foundation.permissions.CameraAvailability
import org.foundation.security.FoundationSecurityPackage
import org.foundation.lifecycle.FoundationLifecyclePackage

import org.foundation.appinfo.FoundationAppInfoPackage
import org.foundation.files.FoundationFilesPackage
import org.foundation.files.FilesHostConfiguration
import org.foundation.http.FoundationNetworkPackage
import org.foundation.http.HttpHostConfiguration
import org.foundation.connectivity.FoundationConnectivityPackage
import org.foundation.image.FoundationImagePackage
import org.foundation.image.ImageHostConfiguration
import org.foundation.image.ExistingSessionInstallationProvider

import org.foundation.session.lite.*
import org.foundation.session.lite.image.*
import org.foundation.session.lite.debug.*
import com.facebook.react.bridge.*
import okhttp3.HttpUrl.Companion.toHttpUrl
import android.app.Application
import com.facebook.react.PackageList
import com.facebook.react.ReactApplication
import com.facebook.react.ReactHost
import com.facebook.react.ReactNativeApplicationEntryPoint.loadReactNative
import com.facebook.react.defaults.DefaultReactHost.getDefaultReactHost

open class MainApplication : Application(), ReactApplication {
  private val installedModulePolicy by lazy { FoundationInstalledModulePolicyV3.forContext(this) }
  private lateinit var filesConfiguration: FilesHostConfiguration
  private lateinit var httpConfiguration: HttpHostConfiguration
  private lateinit var imageConfiguration: ImageHostConfiguration

  /** Override in trusted native composition to verify the real business backend. */
  protected open fun createNativeAuthenticationProvider():
      org.foundation.session.SessionAuthenticationProvider? = null

  private fun sessionConfiguration(
      provider: org.foundation.session.SessionAuthenticationProvider?
  ) =
      SessionHostConfiguration(
          applicationId = BuildConfig.APPLICATION_ID,
          internalHost = BuildConfig.FOUNDATION_INTERNAL_HOST,
          candidateKeyProviderEnabled = BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED,
          candidateKeySigningPolicyHash = BuildConfig.FOUNDATION_CANDIDATE_KEY_SIGNING_POLICY_HASH,
          moduleStorage =
              object : SessionModuleStoragePort {
                override fun <T> withExclusiveLock(
                    context: android.content.Context,
                    work: () -> T
                ): T = FoundationDebugIdentityFiles.locked(context, work)

                override fun validateEmptyLegacyInventory(context: android.content.Context) =
                    FoundationDebugIdentityFiles.legacyEmpty(context)
              },
          authenticationProvider = provider,
          anonymousOnly = provider == null,
          moduleAuthorizer = installedModulePolicy,
          domainOwners = { supplied ->
            val authority =
                supplied as? org.foundation.session.FoundationSessionResourceAuthorityV3
                    ?: error("E_LIFECYCLE_OWNERS_INVALID")
            val http = org.foundation.session.FoundationSessionHttpService(this, authority)
            httpConfiguration =
                HttpHostConfiguration(
                    http, FoundationHostTransportPolicy, http, installedModulePolicy)
            imageConfiguration =
                ImageHostConfiguration(
                    ExistingSessionInstallationProvider, FoundationHostTransportPolicy, authority)
            val imageRegistry=V3ImagePortRegistry()
            val debugRegistry=V3DebugPortRegistry()
            val portableDebug=LiteDebugDomain(this, BuildConfig.FOUNDATION_INTERNAL_HOST)
            if (BuildConfig.FOUNDATION_INTERNAL_HOST) PortableDebugHost.configure(PortableDebugHost.Configuration(portableDebug) { V3DebugIdentityPort(authority,debugRegistry) })
            val portableImage by lazy { AndroidPortableImages.create(this,FoundationHostTransportPolicy::allows,
              { ticket,url ->
                val origin=liteNetworkOrigin().toHttpUrl()
                check(url.scheme==origin.scheme && url.host==origin.host && url.port==origin.port) { "E_IMAGE_AUTH_ORIGIN" }
                imageRegistry.authorization(authority,ticket)
              }, { ticket -> imageRegistry.assertCurrent(ticket,authority) }) }
            val legacyImageConfiguration=imageConfiguration
            imageConfiguration=ImageHostConfiguration(moduleFactory={ caller ->
              val legacy=org.foundation.image.FoundationImageModule(caller,legacyImageConfiguration)
              PortableImageModule(caller, object: PortableImageHost {
                private val io=java.util.concurrent.Executors.newFixedThreadPool(4)
                override val domain get()=portableImage
                override fun port(input: ReadableMap): LiteIdentityPort {
                  val port=V3ImageIdentityPort(authority,checkNotNull(input.getString("moduleId")),imageRegistry)
                  checkImageTicket(checkNotNull(input.getMap("ticket")),port.capture())
                  return port
                }
                override fun <T> submit(work:()->T)=java.util.concurrent.CompletableFuture.supplyAsync(work,io)
                override fun lifecycle(operation:String,input:ReadableMap,promise:Promise) {
                  when(operation) {
                    "capabilities" -> legacy.getLifecycleCapabilitiesV3(input,promise)
                    "admit" -> legacy.admitIdentityV3(input,promise)
                    "begin" -> legacy.beginIdentityCleanupV3(input,promise)
                    "complete" -> legacy.completeIdentityCleanupV3(input,promise)
                    "inspect" -> legacy.inspectRetiredIdentityV3(input,promise)
                    "compact" -> legacy.compactIdentityMetadataV3(input,promise)
                    else -> error("E_IMAGE_PROTOCOL")
                  }
                }
                override fun close() { legacy.invalidate(); io.shutdown() }
              })
            },viewManagerFactory={PortableImageViewManager()})
            val storage = org.foundation.storage.FoundationStorageLifecycleOwnerV3(this, authority)
            filesConfiguration =
                FilesHostConfiguration(BuildConfig.FOUNDATION_INTERNAL_HOST, storage)
            val network =
                org.foundation.http.FoundationNetworkLifecycleOwnerV3(this, httpConfiguration)
            org.foundation.session.FoundationSessionReleaseHostV3.configure(this, authority, network, installedModulePolicy) { caller, bytes, source ->
              @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
              fun evaluate(): Boolean {
                check((caller.javaScriptContextHolder?.get() ?: 0L)!=0L) {"E_RELEASE_CALLER_REALM"}
                com.callstack.repack.NativeScriptLoader(caller).evaluate(bytes,source)
                return true
              }
              evaluate()
            }
            listOf(
                FoundationDebugRuntimeV3.owner(this, authority, network) { previous, fence ->
                  if (BuildConfig.FOUNDATION_INTERNAL_HOST) {
                    debugRegistry.retire(previous); portableDebug.cleanup(LiteIdentity(fence.installation,fence.environment,fence.generation))
                  }
                },
                portableOwner(org.foundation.image.FoundationImageLifecycleOwnerV3(this, legacyImageConfiguration)) { previous, target ->
                  imageRegistry.retire(previous); portableImage.cleanup(target)
                },
                network,
                storage)
          },
      )

  private val bootConfiguration =
      BootHostConfiguration(
          preflight = { context -> FoundationSessionHost.preBootCheck(context) },
          binaryIdentity = { context ->
            "${BuildConfig.VERSION_NAME}:${BuildConfig.VERSION_CODE}:${context.packageManager.getPackageInfo(context.packageName, 0).lastUpdateTime}"
          },
          snapshotObserver = { snapshot -> bootSnapshot = snapshot },
      )
  private val permissionsConfiguration =
      PermissionsHostConfiguration(
          if (BuildConfig.FOUNDATION_INTERNAL_HOST) CameraAvailability.SYSTEM_FEATURE_CAMERA_ANY
          else CameraAvailability.UNAVAILABLE)
  lateinit var bootSnapshot: org.json.JSONObject

  // removed in P3c: real V3 owner still confirms its head; ephemeral work drains first.
  private fun portableOwner(
    owner: org.foundation.storage.ResourceDomainOwnerV3,
    cleanup: (org.foundation.storage.ResourceIdentityV3, LiteIdentity) -> Unit,
  ) = object: org.foundation.storage.ResourceDomainOwnerV3 by owner {
    override fun closeAndConfirm(previousIdentity: org.foundation.storage.ResourceIdentityV3,
      currentFence: org.foundation.storage.ResourceFenceV3, cleanupTicket: String) {
      cleanup(previousIdentity,LiteIdentity(currentFence.installation,currentFence.environment,currentFence.generation))
      owner.closeAndConfirm(previousIdentity,currentFence,cleanupTicket)
    }
  }
  private fun checkImageTicket(input:ReadableMap,current:IdentityTicket) {
    check(input.toHashMap().keys==setOf("identity","realm"))
    val identity=checkNotNull(input.getMap("identity"));val realm=checkNotNull(input.getMap("realm"))
    check(identity.toHashMap().keys==setOf("installation","environment","generation") && realm.toHashMap().keys==setOf("processNonce","realmId"))
    check(identity.getString("installation")==current.identity.installation && identity.getString("environment")==current.identity.environment && identity.getDouble("generation")==current.identity.generation.toDouble() && realm.getString("processNonce")==current.realm.processNonce && realm.getString("realmId")==current.realm.id) { "E_IMAGE_STALE" }
  }

  override val reactHost: ReactHost by lazy {
    getDefaultReactHost(
        context = applicationContext,
        packageList =
            PackageList(this).packages.apply {
              // Packages that cannot be autolinked yet can be added manually here, for example:
              // add(MyReactNativePackage())
              add(FoundationFilesPackage(filesConfiguration))
              add(FoundationNetworkPackage(httpConfiguration))
              add(FoundationSecurityPackage())
              add(FoundationDebugPackage())
              add(FoundationBootPackage())
              add(FoundationImagePackage(imageConfiguration))
              add(FoundationAppInfoPackage())
              add(FoundationLifecyclePackage())
              if (BuildConfig.FOUNDATION_SESSION_LITE) add(org.foundation.session.lite.FoundationSessionLitePackage())
              else add(FoundationSessionPackage())
              add(FoundationConnectivityPackage())
              add(FoundationPermissionsPackage(permissionsConfiguration))
              add(FoundationAppStorePackage())
              add(com.boilerplate.playlet.FoundationVideoPackage())
              add(com.boilerplate.playlet.FoundationWebViewPackage())
            },
    )
  }

  override fun onCreate() {
    super.onCreate()
    com.boilerplate.playlet.PlayletCrashBootstrap.install(this)
    if (BuildConfig.FOUNDATION_SESSION_LITE) {
      startLiteHost()
      return
    }
    FoundationSessionHost.configure(sessionConfiguration(createNativeAuthenticationProvider()))
    org.foundation.storage.FoundationStorageLegacyBarrierV3.configureSourceGuard { context ->
      org.foundation.session.FoundationSessionDebugGateway.usesV3(context)
    }
    FoundationDebugRuntimeV3.configureManagedFilesGuard(this)
    if (BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED) {
      FoundationSessionHost.initializeResourceOwners(this)
    } else {
      filesConfiguration = FilesHostConfiguration(BuildConfig.FOUNDATION_INTERNAL_HOST)
      httpConfiguration =
          HttpHostConfiguration(
              ExistingSessionHttpService(this),
              FoundationHostTransportPolicy,
              controlAuthorizationPolicy = installedModulePolicy)
      imageConfiguration =
          ImageHostConfiguration(ExistingSessionInstallationProvider, FoundationHostTransportPolicy)
    }
    FoundationBootHost.configure(bootConfiguration)
    FoundationAppStoreHostAdapter.configure()
    // Freeze trusted native policy before any RN realm or native scan Activity can query it.
    FoundationPermissionBroker.configure(permissionsConfiguration)
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    loadReactNative(this)
  }
  /** Only native composition can supply authentication; JS cannot install a provider or tokens. */
  protected open fun createLiteAuthenticationProvider(): org.foundation.session.lite.LiteAuthenticationProvider? =
      com.boilerplate.playlet.PlayletAuthProvider()
  protected open fun liteNetworkOrigin(): String =
      if (BuildConfig.FOUNDATION_INTERNAL_HOST) "http://127.0.0.1:18080" else "https://localhost:9443"

  private fun startLiteHost() {
    check(!BuildConfig.FOUNDATION_CANDIDATE_KEY_PROVIDER_ENABLED)
    org.foundation.session.lite.AndroidLiteHost.install(
      org.foundation.session.lite.AndroidLiteHost.Configuration(this,createLiteAuthenticationProvider(),liteNetworkOrigin(),
        internalHost=BuildConfig.FOUNDATION_INTERNAL_HOST,
        release=LiteReleaseHostConfiguration({ installedModulePolicy }) { caller,bytes,source ->
          @OptIn(com.facebook.react.common.annotations.FrameworkAPI::class)
          fun evaluate(): Boolean {
            check((caller.javaScriptContextHolder?.get() ?: 0L)!=0L) { "E_RELEASE_CALLER_REALM" }
            com.callstack.repack.NativeScriptLoader(caller).evaluate(bytes,source)
            return true
          }
          evaluate()
        }, imageTransport=FoundationHostTransportPolicy::allows,
        networkTransport=FoundationHostTransportPolicy::allows))
    FoundationBootHost.configure(BootHostConfiguration(
      preflight = { check(org.foundation.session.lite.AndroidLiteHost.isInstalled()) },
      binaryIdentity = bootConfiguration.binaryIdentity,
      snapshotObserver = { snapshot -> bootSnapshot = snapshot }))
    filesConfiguration = FilesHostConfiguration(moduleFactory = { org.foundation.session.lite.LiteFilesModule(it) })
    httpConfiguration = HttpHostConfiguration(moduleFactory = { org.foundation.session.lite.LiteNetworkModule(it) })
    imageConfiguration=ImageHostConfiguration(moduleFactory={ caller ->
      PortableImageModule(caller,object:PortableImageHost {
        private fun session()=checkNotNull(caller.getNativeModule(FoundationSessionLiteModule::class.java))
        override val domain get()=session().portableImageDomain()
        override fun port(input:ReadableMap):LiteIdentityPort {
          session().authorizePortableModule(checkNotNull(input.getString("moduleId")))
          return session().portableIdentityPort(checkNotNull(input.getMap("ticket")))
        }
        override fun <T> submit(work:()->T)=session().submitPortable(work)
      })
    },viewManagerFactory={PortableImageViewManager()})
    FoundationAppStoreHostAdapter.configure()
    FoundationPermissionBroker.configure(permissionsConfiguration)
    // Boot remains the existing independent ledger; no Session preflight or V3 owners.
    bootSnapshot = FoundationBootLedger.beginHostBoot(this)
    val liteMode = if (BuildConfig.FOUNDATION_INTERNAL_HOST) "internal-lite" else "release-lite"
    android.util.Log.i("FoundationSessionLite","mode=$liteMode oldSessionModules=absent packages=files,network,security,debug,boot,image,appinfo,lifecycle,session-lite,connectivity,permissions,appstore")
    loadReactNative(this)
  }

}
