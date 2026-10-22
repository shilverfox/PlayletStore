import UIKit
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import Darwin

@main
class AppDelegate: RCTAppDelegate {
  private var bootSnapshot: [AnyHashable: Any] = [:]
  private var savedLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?
  private var recoveryObserver: NSObjectProtocol?
  private func showNativeRecovery() {
    automaticallyLoadReactNativeWindow = false
    window.rootViewController = nil
    rootViewFactory().bridge?.invalidate()
    rootViewFactory().bridge = nil
    // RN 0.84 RCTHost has no public invalidate. Replacing its owning factory releases it;
    // RCTHost.dealloc invalidates the RN instance. The replacement does not start JS.
    reactNativeFactory = RCTReactNativeFactory(delegate: self)
    window = UIWindow(frame: UIScreen.main.bounds)
    window.rootViewController = FoundationBootLedger.recoveryController(snapshot: bootSnapshot, retry: { [weak self] in
      guard let self = self else { return }
      do {
        self.bootSnapshot = try FoundationBootLedger.retryHostBoot(self.bootSnapshot["bootId"] as? String ?? "unavailable")
        self.reactNativeFactory = RCTReactNativeFactory(delegate: self)
        self.automaticallyLoadReactNativeWindow = true
        self.reactNativeFactory.startReactNative(withModuleName: self.moduleName ?? "Boilerplate", in: self.window, initialProperties: self.initialProps, launchOptions: self.savedLaunchOptions)
      } catch { /* Retain the native recovery view and existing data. */ }
    })
    window.makeKeyAndVisible()
  }
  override func application(_ application: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    guard !(bootSnapshot["recoveryRequired"] as? Bool ?? true), Bundle.main.object(forInfoDictionaryKey: "FoundationInternalHost") as? String == "YES" else { return false }
    return RCTLinkingManager.application(application, open: url, options: options)
  }
  override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey : Any]? = nil) -> Bool {
    self.moduleName = "Boilerplate"
    self.dependencyProvider = RCTAppDependencyProvider()

    // You can add your custom initial props in the dictionary below.
    // They will be passed down to the ViewController used by React Native.
    self.initialProps = [:]
    savedLaunchOptions = launchOptions
    bootSnapshot = FoundationBootLedger.beginHostBoot()
    recoveryObserver = NotificationCenter.default.addObserver(forName: Notification.Name("FoundationBootPreparedReload"), object: nil, queue: .main) { [weak self] notification in
      guard let self = self, let snapshot = notification.userInfo else { return }
      self.bootSnapshot = snapshot
      if snapshot["recoveryRequired"] as? Bool ?? true { self.showNativeRecovery() }
    }
    let internalHost = Bundle.main.object(forInfoDictionaryKey: "FoundationInternalHost") as? String == "YES"
    let arguments = ProcessInfo.processInfo.arguments
    var diagnostic = "all"
    if internalHost, let index = arguments.firstIndex(of: "-FoundationDiagnostic"), arguments.indices.contains(index + 1) {
      let requested = arguments[index + 1]
      if ["core", "transfer", "images", "image-identity", "session-network", "permissions", "release", "upgrade"].contains(requested) { diagnostic = requested }
    }
    var foundationProps: [AnyHashable: Any] = ["foundationDiagnostic": diagnostic, "foundationInternalNativeHost": internalHost, "foundationConfigRecoveryRequest": internalHost && arguments.contains("-FoundationConfigRecovery"), "foundationSessionDiagnosticRequest": internalHost && arguments.contains("-FoundationSessionDiagnostic")]
    foundationProps["foundationPermissionsRequest"] = internalHost && arguments.contains("-FoundationPermissionsRequest")
    if internalHost, let index = arguments.firstIndex(of: "-FoundationReleaseCancellation"), arguments.indices.contains(index + 1) {
      let mode = arguments[index + 1]
      if ["native-first", "shared-marker", "native-ack"].contains(mode) { foundationProps["foundationReleaseCancellationProbe"] = mode }
    }
    if internalHost, let index = arguments.firstIndex(of: "-FoundationHostProfile"), arguments.indices.contains(index + 1) {
      let profile = arguments[index + 1]
      if ["business", "internal-tools", "diagnostic-services", "diagnostic-producer"].contains(profile) { foundationProps["foundationHostProfile"] = profile }
    }
    if internalHost, let index = arguments.firstIndex(of: "-FoundationReleaseHealth"), arguments.indices.contains(index + 1) {
      let mode = arguments[index + 1]
      if ["native-first", "shared-marker", "native-ack"].contains(mode) { foundationProps["foundationReleaseHealthProbe"] = mode }
    }
    self.initialProps = foundationProps
    if internalHost && arguments.contains("-FoundationBootRetry") {
      do { bootSnapshot = try FoundationBootLedger.retryHostBoot(bootSnapshot["bootId"] as? String ?? "unavailable") }
      catch { /* Keep existing state and show native recovery. */ }
    }
    if internalHost && !(bootSnapshot["recoveryRequired"] as? Bool ?? true) && arguments.contains("-FoundationBootFault") {
      kill(getpid(), SIGKILL)
      return false
    }
    if bootSnapshot["recoveryRequired"] as? Bool ?? true {
      automaticallyLoadReactNativeWindow = false
      let result = super.application(application, didFinishLaunchingWithOptions: launchOptions)
      window = UIWindow(frame: UIScreen.main.bounds)
      showNativeRecovery()
      return result
    }
    return super.application(application, didFinishLaunchingWithOptions: launchOptions)
  }

  override func sourceURL(for bridge: RCTBridge) -> URL? {
    self.bundleURL()
  }

  override func bundleURL() -> URL? {
#if DEBUG
    RCTBundleURLProvider.sharedSettings().jsBundleURL(forBundleRoot: "index")
#else
    Bundle.main.url(forResource: "main", withExtension: "jsbundle")
#endif
  }
}
