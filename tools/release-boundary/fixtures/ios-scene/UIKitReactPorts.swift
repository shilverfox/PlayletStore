// Host-only control-flow ports. These intentionally do not simulate UIKit, RN,
// keychain, rendering, network, Boot persistence or native Session authorization.
import Foundation
import CoreGraphics

public enum ScenePortTrace {
  public static var starts = 0
  public static var keyedWindows: [UIWindow] = []
  public static var factories = 0
  public static var beginBoot = 0
  public static var retries = 0
  public static var links: [URL] = []
  public static var launchURLs: [URL] = []
  public static var adapterConfigurations: [String] = []
  public static var recoveryRequired = false
  public static var internalHost = false
  public static var retryFails = false
}
public class UIView: NSObject {}
public class UIViewController: NSObject { public var view = UIView() }
public class UIResponder: NSObject {}
public protocol UIApplicationDelegate: AnyObject {}
public class UIApplication: NSObject {
  public static let shared = UIApplication()
  public var delegate: UIApplicationDelegate?
  public struct LaunchOptionsKey: Hashable {
    public let rawValue: String;
    public init(rawValue: String) { self.rawValue = rawValue };
    public static let url = Self(rawValue: "url");
    public static let sourceApplication = Self(rawValue: "sourceApplication");
    public static let annotation = Self(rawValue: "annotation");
    public static let userActivityDictionary = Self(rawValue: "userActivityDictionary")
  }
  public struct OpenURLOptionsKey: Hashable { public let rawValue: String; public init(rawValue: String) { self.rawValue = rawValue }; public static let sourceApplication = Self(rawValue: "sourceApplication"); public static let annotation = Self(rawValue: "annotation"); public static let openInPlace = Self(rawValue: "openInPlace") }
}
public class UIScreen: NSObject { public static let main = UIScreen(); public var bounds = CGRect(x: 0, y: 0, width: 320, height: 640) }
public class UISceneSession: NSObject {
  public typealias Role = String
  public let persistentIdentifier: String
  public let role: Role
  public init(_ id: String, role: Role = "UIWindowSceneSessionRoleApplication") { persistentIdentifier = id; self.role = role }
}
public class UIScene: NSObject {
  public enum ActivationState { case unattached, foregroundActive, foregroundInactive, background }
  public var activationState: ActivationState = .foregroundActive
  public let session: UISceneSession
  public init(session: UISceneSession) { self.session = session }
  public class ConnectionOptions: NSObject {
    public var urlContexts: Set<UIOpenURLContext> = []
    public var userActivities: Set<NSUserActivity> = []
  }
}
public class UIWindowScene: UIScene { public var screen = UIScreen.main }
public protocol UIWindowSceneDelegate: AnyObject {}
public class UIWindow: NSObject {
  public var windowScene: UIWindowScene?
  public var rootViewController: UIViewController?
  public var isHidden = true
  public init(windowScene: UIWindowScene) { self.windowScene = windowScene }
  public init(frame: CGRect) { super.init() }
  public func makeKeyAndVisible() { isHidden = false; ScenePortTrace.keyedWindows.append(self) }
}
public class UISceneConfiguration: NSObject {
  public var name: String?
  public let sessionRole: UISceneSession.Role
  public var delegateClass: AnyClass?
  public var sceneClass: AnyClass?
  public init(name: String?, sessionRole: UISceneSession.Role) { self.name = name; self.sessionRole = sessionRole }
}
public class UISceneOpenURLOptions: NSObject { public var sourceApplication: String?; public var annotation: Any?; public var openInPlace = false }
public class UIOpenURLContext: NSObject { public let url: URL; public let options: UISceneOpenURLOptions; public init(_ url: URL) { self.url = url; options = UISceneOpenURLOptions() } }
public class NSUserActivity: NSObject { public var webpageURL: URL? }
public enum Bundle {
  public static let main = BundlePort()
}
public final class BundlePort {
  public func object(forInfoDictionaryKey key: String) -> Any? { key == "FoundationInternalHost" ? (ScenePortTrace.internalHost ? "YES" : "NO") : nil }
  public func url(forResource: String, withExtension: String) -> URL? { URL(fileURLWithPath: "/test/main.jsbundle") }
}
public class RCTBridge: NSObject { public func invalidate() {} }
public class RCTRootViewFactory: NSObject { public var bridge: RCTBridge? }
public class RCTAppDependencyProvider: NSObject {}
public class RCTDefaultReactNativeFactoryDelegate: UIResponder {
  public var dependencyProvider: RCTAppDependencyProvider?
  public func sourceURL(for bridge: RCTBridge) -> URL? { nil }
  public func bundleURL() -> URL? { nil }
}
public class RCTReactNativeFactory: NSObject {
  public let rootViewFactory = RCTRootViewFactory()
  public init(delegate: AnyObject) { ScenePortTrace.factories += 1 }
  public func startReactNative(withModuleName: String, in window: UIWindow?, initialProperties: [AnyHashable: Any]? = nil, launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) {
    precondition(window?.windowScene != nil, "RN must start on a scene-owned window")
    ScenePortTrace.starts += 1
    if let url = launchOptions?[.url] as? URL { ScenePortTrace.launchURLs.append(url) }
    window?.rootViewController = UIViewController()
    window?.makeKeyAndVisible()
  }
}
public class RCTAppDelegate: UIResponder, UIApplicationDelegate {
  public var window: UIWindow!
  public var automaticallyLoadReactNativeWindow = true
  public var reactNativeFactory: RCTReactNativeFactory!
  public var moduleName: String?
  public var initialProps: [AnyHashable: Any]?
  public var dependencyProvider: RCTAppDependencyProvider?
  public func rootViewFactory() -> RCTRootViewFactory { reactNativeFactory.rootViewFactory }
  public func application(_ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
    reactNativeFactory = RCTReactNativeFactory(delegate: self)
    precondition(!automaticallyLoadReactNativeWindow, "legacy frame window must be disabled before super.didFinish")
    return true
  }
  public func application(_ application: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any] = [:]) -> Bool { false }
  public func application(_ application: UIApplication, configurationForConnecting connectingSceneSession: UISceneSession, options: UIScene.ConnectionOptions) -> UISceneConfiguration { UISceneConfiguration(name: "Default", sessionRole: connectingSceneSession.role) }
  public func application(_ application: UIApplication, didDiscardSceneSessions sceneSessions: Set<UISceneSession>) {}
  public func sourceURL(for bridge: RCTBridge) -> URL? { nil }
  public func bundleURL() -> URL? { nil }
}
public final class RCTBundleURLProvider { public static func sharedSettings() -> RCTBundleURLProvider { RCTBundleURLProvider() }; public func jsBundleURL(forBundleRoot: String) -> URL? { URL(string: "http://localhost:8081/index.bundle") } }
public enum RCTLinkingManager {
  public static func application(_ application: UIApplication, open url: URL, options: [UIApplication.OpenURLOptionsKey: Any]) -> Bool { ScenePortTrace.links.append(url); return true }
}
public enum FoundationImageHostAdapter { public static func configure() { ScenePortTrace.adapterConfigurations.append("image") } }
public enum FoundationSessionHostAdapter {
  public static func configure() { ScenePortTrace.adapterConfigurations.append("session") }
  public static func configureLiteFromRegistry() { ScenePortTrace.adapterConfigurations.append("session") }
}
public enum FoundationBootHostAdapter { public static func configure() {
  precondition(ScenePortTrace.adapterConfigurations.last == "session", "Session authority must be configured before Boot")
  ScenePortTrace.adapterConfigurations.append("boot")
} }
public enum FoundationNetworkHostAdapter { public static func configure() { ScenePortTrace.adapterConfigurations.append("http") } }
public enum FoundationFilesHostAdapter { public static func configure() { ScenePortTrace.adapterConfigurations.append("files") } }
public enum FoundationAppStoreHostAdapter { public static func configure() { ScenePortTrace.adapterConfigurations.append("app-store") } }
public enum PlayletNativeCapabilities { public static func installCrashAndAnrHooks() {} }
public final class RecoveryControllerPort: UIViewController {
  public let retry: () -> Void
  public init(retry: @escaping () -> Void) { self.retry = retry }
}
public enum FoundationBootLedger {
  public static func beginHostBoot() -> [AnyHashable: Any] { ScenePortTrace.beginBoot += 1; return ["bootId": "port-boot", "recoveryRequired": ScenePortTrace.recoveryRequired, "revision": NSNumber(value: 1)] }
  public static func retryHostBoot(_ boot: String) throws -> [AnyHashable: Any] { ScenePortTrace.retries += 1; if ScenePortTrace.retryFails { throw NSError(domain: "port", code: 1) }; return ["bootId": "port-retry", "recoveryRequired": false, "revision": NSNumber(value: 100)] }
  public static func recoveryController(snapshot: [AnyHashable: Any], retry: @escaping () -> Void) -> UIViewController { RecoveryControllerPort(retry: retry) }
}
