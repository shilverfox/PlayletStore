import Foundation

func check(_ condition: @autoclosure () -> Bool, _ message: String) {
  precondition(condition(), message)
}
func reset(recovery: Bool = false, internalHost: Bool = false) {
  UIApplication.shared.delegate = nil
  ScenePortTrace.starts = 0
  ScenePortTrace.factories = 0
  ScenePortTrace.beginBoot = 0
  ScenePortTrace.retries = 0
  ScenePortTrace.links = []
  ScenePortTrace.launchURLs = []
  ScenePortTrace.adapterConfigurations = []
  ScenePortTrace.keyedWindows = []
  ScenePortTrace.recoveryRequired = recovery
  ScenePortTrace.internalHost = internalHost
  ScenePortTrace.retryFails = false
}
func launch(_ options: [UIApplication.LaunchOptionsKey: Any]? = nil) -> AppDelegate {
  let app = AppDelegate()
  UIApplication.shared.delegate = app
  check(app.application(UIApplication.shared, didFinishLaunchingWithOptions: options), "launch accepted")
  return app
}
func connect(_ delegate: FoundationSceneDelegate, _ id: String, url: URL? = nil) -> UIWindowScene {
  let session = UISceneSession(id)
  let scene = UIWindowScene(session: session)
  let options = UIScene.ConnectionOptions()
  if let url = url { options.urlContexts = [UIOpenURLContext(url)] }
  delegate.scene(scene, willConnectTo: session, options: options)
  return scene
}
func reload(revision: UInt64, recovery: Bool = true) {
  NotificationCenter.default.post(name: Notification.Name("FoundationBootPreparedReload"), object: nil,
    userInfo: ["bootId": "reloaded-boot", "revision": NSNumber(value: revision), "recoveryRequired": recovery])
}

// Healthy boot: prepare native authority before JS; duplicate/stale callbacks do
// not create a second React root, and a new owner reuses the existing window.
do {
  reset()
  let app = launch()
  _ = app.application(UIApplication.shared, didFinishLaunchingWithOptions: nil)
  check(ScenePortTrace.beginBoot == 1 && ScenePortTrace.factories == 1, "launch prepares once")
  check(ScenePortTrace.adapterConfigurations == ["session", "boot", "image", "http", "files", "app-store"], "native adapters prepared once")
  check(ScenePortTrace.starts == 0, "no JS before a scene owns presentation")
  let first = FoundationSceneDelegate()
  let scene = connect(first, "healthy-a")
  let window = first.window!
  let root = window.rootViewController!
  check(ScenePortTrace.starts == 1 && window.windowScene === scene, "start inside scene window")
  first.scene(scene, willConnectTo: scene.session, options: UIScene.ConnectionOptions())
  check(first.window === window && ScenePortTrace.starts == 1, "duplicate connect reuses window")
  let rejected = FoundationSceneDelegate()
  let rejectedScene = connect(rejected, "healthy-rejected")
  check(rejected.window == nil && !window.isHidden, "second owner rejected")
  rejected.sceneDidDisconnect(rejectedScene)
  check(!window.isHidden, "rejected owner cannot disconnect active root")
  first.sceneDidDisconnect(scene)
  check(window.isHidden && window.windowScene == nil, "detach hides and unbinds window")
  let next = FoundationSceneDelegate()
  let nextScene = connect(next, "healthy-next")
  check(next.window === window && window.rootViewController === root && window.windowScene === nextScene, "reconnect reuses RN root and window")
  first.sceneDidDisconnect(scene)
  check(!window.isHidden && window.windowScene === nextScene && ScenePortTrace.starts == 1, "stale owner cannot detach current window")
}

// Recovery can arrive before the first scene. Failure preserves recovery; old
// callbacks cannot retry after a new owner/epoch, while current retry starts JS
// on the SAME window and becomes unusable after successful admission.
do {
  reset()
  let app = launch()
  reload(revision: 2)
  check(ScenePortTrace.starts == 0, "early recovery has no eager JS")
  let first = FoundationSceneDelegate()
  let scene = connect(first, "recovery-a")
  let window = first.window!
  let oldController = window.rootViewController as! RecoveryControllerPort
  check(ScenePortTrace.starts == 0, "recovery blocks JS")
  ScenePortTrace.retryFails = true
  oldController.retry()
  check(ScenePortTrace.retries == 1 && ScenePortTrace.starts == 0 && window.rootViewController === oldController, "native retry failure preserves recovery")
  ScenePortTrace.retryFails = false
  first.sceneDidDisconnect(scene)
  let second = FoundationSceneDelegate()
  _ = connect(second, "recovery-b")
  let current = window.rootViewController as! RecoveryControllerPort
  oldController.retry()
  check(ScenePortTrace.retries == 1 && ScenePortTrace.starts == 0, "stale owner retry never calls native ledger")
  reload(revision: 3)
  let latest = window.rootViewController as! RecoveryControllerPort
  current.retry()
  check(ScenePortTrace.retries == 1, "stale recovery epoch cannot retry")
  latest.retry()
  check(ScenePortTrace.retries == 2 && ScenePortTrace.starts == 1 && second.window === window, "current retry reuses window then starts JS")
  latest.retry()
  check(ScenePortTrace.retries == 2 && ScenePortTrace.starts == 1, "successful retry token is consumed")
  // The retry's revision=100 is authoritative; an older recovery cannot regress it.
  reload(revision: 3)
  check(!(window.rootViewController is RecoveryControllerPort), "stale revision cannot re-open recovery")
  reload(revision: 0)
  check(window.rootViewController is RecoveryControllerPort, "unavailable storage snapshot remains fail-closed recovery")
  _ = app
}

// A running host receiving native recovery replaces the React presentation;
// reconnect preserves recovery, and retry is still fenced by owner generation.
do {
  reset()
  let app = launch()
  let first = FoundationSceneDelegate()
  let scene = connect(first, "running-a")
  let window = first.window!
  let root = window.rootViewController!
  reload(revision: 2)
  check(window.rootViewController !== root && window.rootViewController is RecoveryControllerPort, "native recovery replaces running React surface")
  check(ScenePortTrace.starts == 1 && ScenePortTrace.factories == 2, "replacement factory remains dormant")
  first.sceneDidDisconnect(scene)
  let next = FoundationSceneDelegate()
  _ = connect(next, "running-b")
  check(next.window === window && window.rootViewController is RecoveryControllerPort, "detached recovery is presented on reused window")
  (window.rootViewController as! RecoveryControllerPort).retry()
  check(ScenePortTrace.starts == 2, "new healthy boot restarts once after recovery")
  _ = app
}

let cold = URL(string: "foundation://developer/cold")!
let warm = URL(string: "foundation://developer/warm")!
// Production cannot receive developer URLs, through legacy launch options,
// scene cold contexts, scene warm callbacks or UIApplication fallback.
do {
  reset()
  let app = launch([.url: cold, .sourceApplication: "external", .annotation: "untrusted"])
  let owner = FoundationSceneDelegate()
  let scene = connect(owner, "production", url: cold)
  owner.scene(scene, openURLContexts: [UIOpenURLContext(warm)])
  check(!app.application(UIApplication.shared, open: warm), "legacy fallback is closed")
  check(ScenePortTrace.launchURLs.isEmpty && ScenePortTrace.links.isEmpty, "production developer URL boundary")
  owner.sceneDidDisconnect(scene)
  let replacement = FoundationSceneDelegate()
  _ = connect(replacement, "production-reconnect", url: warm)
  check(ScenePortTrace.starts == 1 && ScenePortTrace.links.isEmpty, "production retained-root connection URL remains denied")
}
// Internal cold link has one route (launch options); warm link has one route
// (scene event). Duplicate connection and UIApplication fallback cannot replay.
do {
  reset(internalHost: true)
  let app = launch([.url: URL(string: "foundation://legacy-must-not-replay")!])
  let owner = FoundationSceneDelegate()
  let scene = connect(owner, "internal", url: cold)
  owner.scene(scene, willConnectTo: scene.session, options: UIScene.ConnectionOptions())
  check(ScenePortTrace.launchURLs == [cold] && ScenePortTrace.links.isEmpty, "cold URL consumed exactly once through RN launch")
  owner.scene(scene, openURLContexts: [UIOpenURLContext(warm)])
  check(!app.application(UIApplication.shared, open: warm), "UIApplication cannot duplicate scene warm link")
  check(ScenePortTrace.links == [warm], "one warm scene event")
  reload(revision: 2)
  owner.scene(scene, openURLContexts: [UIOpenURLContext(warm)])
  check(ScenePortTrace.links == [warm], "recovery blocks warm links")
}
// A SceneDelegate must also authenticate the concrete callback scene, not just
// its owner token. Exercise wrong session, wrong live scene, and old callbacks
// after the SAME delegate reconnects to a replacement scene.
do {
  reset(internalHost: true)
  let app = launch()
  let owner = FoundationSceneDelegate()
  let wrongScene = UIWindowScene(session: UISceneSession("scene-actual"))
  owner.scene(wrongScene, willConnectTo: UISceneSession("wrong-callback-session"), options: UIScene.ConnectionOptions())
  check(owner.window == nil && ScenePortTrace.starts == 0, "mismatched callback session must not acquire ownership")
  let scene = connect(owner, "scene-owned")
  let window = owner.window!
  owner.scene(wrongScene, willConnectTo: wrongScene.session, options: UIScene.ConnectionOptions())
  check(owner.window === window && window.windowScene === scene, "live delegate cannot silently attach a different scene")
  owner.scene(wrongScene, openURLContexts: [UIOpenURLContext(warm)])
  check(ScenePortTrace.links.isEmpty, "wrong scene cannot send URLs as current owner")
  owner.sceneDidDisconnect(wrongScene)
  check(!window.isHidden && window.windowScene === scene, "wrong scene cannot disconnect current owner")
  owner.sceneDidDisconnect(scene)
  let replacement = connect(owner, "scene-replacement")
  check(owner.window === window && window.windowScene === replacement, "same delegate can reconnect after detachment")
  owner.scene(scene, openURLContexts: [UIOpenURLContext(warm)])
  owner.sceneDidDisconnect(scene)
  check(ScenePortTrace.links.isEmpty && !window.isHidden && window.windowScene === replacement, "old scene callbacks cannot act on replacement attachment")
  owner.scene(replacement, openURLContexts: [UIOpenURLContext(warm)])
  check(ScenePortTrace.links == [warm] && ScenePortTrace.starts == 1, "replacement scene is admitted without restarting RN")
  _ = app
}
// A reconnect may deliver a URL through connectionOptions while the retained
// RN root is already running. It must use the warm route once, not disappear
// because the first-launch-only path is no longer applicable.
do {
  reset(internalHost: true)
  let app = launch()
  let first = FoundationSceneDelegate()
  let original = connect(first, "connection-link-first")
  let root = first.window!.rootViewController!
  first.sceneDidDisconnect(original)
  let next = FoundationSceneDelegate()
  let replacement = connect(next, "connection-link-replacement", url: warm)
  check(ScenePortTrace.starts == 1 && next.window!.rootViewController === root, "connection URL reconnect retains running root")
  check(ScenePortTrace.launchURLs.isEmpty && ScenePortTrace.links == [warm], "running-root connection URL must be delivered as one warm event")
  let duplicate = UIScene.ConnectionOptions()
  duplicate.urlContexts = [UIOpenURLContext(warm)]
  next.scene(replacement, willConnectTo: replacement.session, options: duplicate)
  check(ScenePortTrace.links == [warm], "duplicate connection callback cannot replay connection URL")
  _ = app
}

do {
  reset(recovery: true, internalHost: true)
  let app = launch()
  let owner = FoundationSceneDelegate()
  let scene = connect(owner, "recovery-connect-url", url: cold)
  check(owner.window!.rootViewController is RecoveryControllerPort && ScenePortTrace.starts == 0, "native begin recovery blocks first JS")
  owner.sceneDidDisconnect(scene)
  let replacement = FoundationSceneDelegate()
  _ = connect(replacement, "recovery-connect-url-replacement", url: warm)
  check(ScenePortTrace.links.isEmpty && ScenePortTrace.launchURLs.isEmpty && ScenePortTrace.starts == 0, "recovery connection URL cannot enter retained or new RN")
  _ = app
}

// Exercise AppDelegate's second layer directly: delegate-side filtering must
// not be the only protection for presentation authority.
do {
  reset(internalHost: true)
  let app = launch()
  let scene = UIWindowScene(session: UISceneSession("host-port-owner"))
  let other = UIWindowScene(session: UISceneSession("host-port-wrong"))
  let window = app.attachFoundationScene(scene, owner: "known-owner", connectionOptions: UIScene.ConnectionOptions())!
  check(app.attachFoundationScene(other, owner: "known-owner", connectionOptions: UIScene.ConnectionOptions()) == nil, "host rejects same-owner concrete scene replacement")
  app.openFoundationSceneURLs([UIOpenURLContext(warm)], scene: other, owner: "known-owner")
  check(ScenePortTrace.links.isEmpty, "host independently rejects wrong-scene URL")
  check(!app.disconnectFoundationScene(other, owner: "known-owner") && !window.isHidden, "host independently rejects wrong-scene disconnect")
  app.openFoundationSceneURLs([UIOpenURLContext(warm)], scene: scene, owner: "wrong-owner")
  check(ScenePortTrace.links.isEmpty && !app.disconnectFoundationScene(scene, owner: "wrong-owner"), "host requires both owner and concrete scene")
  app.openFoundationSceneURLs([UIOpenURLContext(warm)], scene: scene, owner: "known-owner")
  check(ScenePortTrace.links == [warm] && app.disconnectFoundationScene(scene, owner: "known-owner"), "correct host ownership remains usable")
}

// UIKit owns lifecycle notifications. Scene callbacks must not synthesize them
// again, or the existing FoundationLifecycle/RN AppState observers double-fire.
do {
  reset()
  let app = launch()
  let owner = FoundationSceneDelegate()
  let scene = connect(owner, "lifecycle")
  var posted = 0
  let token = NotificationCenter.default.addObserver(forName: nil, object: nil, queue: nil) { _ in posted += 1 }
  owner.sceneDidBecomeActive(scene)
  owner.sceneWillResignActive(scene)
  owner.sceneWillEnterForeground(scene)
  owner.sceneDidEnterBackground(scene)
  NotificationCenter.default.removeObserver(token)
  check(posted == 0, "scene callbacks must not synthesize duplicate lifecycle notifications")
  _ = app
}
print("PASS main: Boot-before-JS, recovery failure/epochs/revisions, same-window retry, owner fencing, Production and exactly-once internal URLs")
