import UIKit
import FoundationNativeDeepLink
import React
import React_RCTAppDelegate
import ReactAppDependencyProvider
import Darwin

@main
class AppDelegate: RCTAppDelegate {
  private var bootSnapshot: [AnyHashable: Any] = [:]
  private var savedLaunchOptions: [UIApplication.LaunchOptionsKey: Any]?
  private var recoveryObserver: NSObjectProtocol?
  private let sceneHost = FoundationSceneHostState()
  private var factoryPrepared = false
  private var attachedScene: UIWindowScene?
  private var ownedSceneWindow: UIWindow?
  private var didPrepare = false
  private var internalHost: Bool { Bundle.main.object(forInfoDictionaryKey: "FoundationInternalHost") as? String == "YES" }

  deinit { if let observer = recoveryObserver { NotificationCenter.default.removeObserver(observer) } }

  private func showNativeRecovery() {
    let invalidate = sceneHost.enterRecovery()
    if invalidate && factoryPrepared {
      ownedSceneWindow?.rootViewController = nil
      rootViewFactory().bridge?.invalidate()
      rootViewFactory().bridge = nil
      // Releasing the owning factory invalidates RN 0.84's RCTHost. A replacement stays dormant.
      reactNativeFactory = RCTReactNativeFactory(delegate: self)
    }
    renderPreparedHost()
  }

  private func renderPreparedHost(coldURL: UIOpenURLContext? = nil) {
    guard factoryPrepared, sceneHost.activeOwner != nil, let sceneWindow = ownedSceneWindow, attachedScene != nil else { return }
    if sceneHost.phase == .recovery {
      guard let token = sceneHost.retryToken() else { return }
      sceneWindow.rootViewController = FoundationBootLedger.recoveryController(snapshot: bootSnapshot, retry: { [weak self, weak sceneWindow] in
        guard let self = self, let sceneWindow = sceneWindow,
              self.ownedSceneWindow === sceneWindow, self.sceneHost.isCurrentRetry(token) else { return }
        do {
          let snapshot = try FoundationBootLedger.retryHostBoot(self.bootSnapshot["bootId"] as? String ?? "unavailable")
          guard !(snapshot["recoveryRequired"] as? Bool ?? true), self.sceneHost.acceptSuccessfulNativeRetry(token) else { return }
          self.bootSnapshot = snapshot
          self.reactNativeFactory = RCTReactNativeFactory(delegate: self)
          self.renderPreparedHost()
        } catch { /* Preserve recovery, identity and existing data. */ }
      })
      NSLog("FoundationScene presentation=recovery window=%@", String(describing: ObjectIdentifier(sceneWindow)))
      sceneWindow.makeKeyAndVisible()
      return
    }
    if sceneHost.phase == .prepared {
      var options = savedLaunchOptions ?? [:]
      if let context = coldURL, sceneHost.permitsDeveloperURL(internalHost: internalHost) {
        options[.url] = context.url
        options[.sourceApplication] = context.options.sourceApplication
        options[.annotation] = context.options.annotation
        NSLog("FoundationScene developer-url=cold-admitted")
      }
      guard sceneHost.beginReactNative() else { return }
      reactNativeFactory.startReactNative(withModuleName: moduleName ?? "Boilerplate", in: sceneWindow, initialProperties: initialProps, launchOptions: options)
      NSLog("FoundationScene presentation=rn-start window=%@", String(describing: ObjectIdentifier(sceneWindow)))
    }
    sceneWindow.makeKeyAndVisible()
  }

  func attachFoundationScene(_ scene: UIWindowScene, owner: String, connectionOptions: UIScene.ConnectionOptions) -> UIWindow? {
    if let current = attachedScene, current !== scene { NSLog("FoundationScene scene=rejected"); return nil }
    let connection = sceneHost.connect(owner: owner)
    guard connection != .rejected else { NSLog("FoundationScene owner=rejected"); return nil }
    if connection == .duplicate { return ownedSceneWindow }
    let reconnectingRunningHost = sceneHost.phase == .running
    if let existing = ownedSceneWindow {
      existing.windowScene = scene
    } else {
      let sceneWindow = UIWindow(windowScene: scene)
      ownedSceneWindow = sceneWindow
      window = sceneWindow
    }
    attachedScene = scene
    if let sceneWindow = ownedSceneWindow {
      NSLog("FoundationScene owner=attached window=%@", String(describing: ObjectIdentifier(sceneWindow)))
    }
    let contexts = connectionOptions.urlContexts
    // An initial URL has one route: RN launch options. Never also emit it as a warm event.
    renderPreparedHost(coldURL: contexts.count == 1 ? contexts.first : nil)
    if reconnectingRunningHost { openFoundationSceneURLs(contexts, scene: scene, owner: owner) }
    return ownedSceneWindow
  }

  func disconnectFoundationScene(_ scene: UIWindowScene, owner: String) -> Bool {
    guard attachedScene === scene, sceneHost.disconnect(owner: owner) else { return false }
    ownedSceneWindow?.isHidden = true
    ownedSceneWindow?.windowScene = nil
    attachedScene = nil
    NSLog("FoundationScene owner=disconnected")
    return true
  }

  func openFoundationSceneURLs(_ contexts: Set<UIOpenURLContext>, scene: UIWindowScene, owner: String) {
    guard attachedScene === scene, sceneHost.activeOwner == owner, sceneHost.phase == .running,
          sceneHost.permitsDeveloperURL(internalHost: internalHost), !(bootSnapshot["recoveryRequired"] as? Bool ?? true) else { return }
    for context in contexts.sorted(by: { $0.url.absoluteString < $1.url.absoluteString }) {
      var options: [UIApplication.OpenURLOptionsKey: Any] = [:]
      options[.sourceApplication] = context.options.sourceApplication
      options[.annotation] = context.options.annotation
      options[.openInPlace] = context.options.openInPlace
      _ = RCTLinkingManager.application(UIApplication.shared, open: context.url, options: options)
      NSLog("FoundationScene developer-url=warm-admitted")
    }
  }

  override func application(_ application: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool {
    // Scene connection/openURLContexts are the sole delivery routes for this scene-based host.
    return false
  }

  override func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration {
    let configuration = UISceneConfiguration(name: "Foundation Main Scene", sessionRole: connectingSceneSession.role)
    configuration.sceneClass = UIWindowScene.self
    configuration.delegateClass = FoundationSceneDelegate.self
    return configuration
  }
  override func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey : Any]? = nil) -> Bool {
    guard !didPrepare else { return true }
    didPrepare = true
    PlayletNativeCapabilities.installCrashAndAnrHooks()
    automaticallyLoadReactNativeWindow = false
    if Bundle.main.object(forInfoDictionaryKey: "FoundationSessionLite") as? String == "YES" {
      FoundationSessionHostAdapter.configureLiteFromRegistry()
    } else {
      FoundationSessionHostAdapter.configure()
    }
    FoundationBootHostAdapter.configure()
    FoundationImageHostAdapter.configure()
    FoundationNetworkHostAdapter.configure()
    FoundationFilesHostAdapter.configure()
    FoundationAppStoreHostAdapter.configure()
    self.moduleName = "Boilerplate"
    self.dependencyProvider = RCTAppDependencyProvider()

    // You can add your custom initial props in the dictionary below.
    // They will be passed down to the ViewController used by React Native.
    self.initialProps = [:]
    savedLaunchOptions = launchOptions
    savedLaunchOptions?.removeValue(forKey: .url)
    savedLaunchOptions?.removeValue(forKey: .sourceApplication)
    savedLaunchOptions?.removeValue(forKey: .annotation)
    bootSnapshot = FoundationBootLedger.beginHostBoot()
    recoveryObserver = NotificationCenter.default.addObserver(forName: Notification.Name("FoundationBootPreparedReload"), object: nil, queue: .main) { [weak self] notification in
      guard let self = self, let snapshot = notification.userInfo else { return }
      let revision = (snapshot["revision"] as? NSNumber)?.uint64Value ?? 0
      let currentRevision = (self.bootSnapshot["revision"] as? NSNumber)?.uint64Value ?? 0
      if revision > 0 && revision < currentRevision { return }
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
    _ = sceneHost.prepare(recoveryRequired: bootSnapshot["recoveryRequired"] as? Bool ?? true)
    let result = super.application(application, didFinishLaunchingWithOptions: savedLaunchOptions)
    factoryPrepared = true
    NSLog("FoundationScene host=prepared")
    return result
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
