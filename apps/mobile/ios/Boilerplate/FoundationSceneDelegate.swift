import UIKit

final class FoundationSceneDelegate: UIResponder, UIWindowSceneDelegate {
  var window: UIWindow?
  private let owner = UUID().uuidString
  private weak var attachedWindowScene: UIWindowScene?

  func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
    guard let scene = scene as? UIWindowScene, let app = UIApplication.shared.delegate as? AppDelegate else { return }
    guard scene.session === session else { return }
    if let current = attachedWindowScene, current !== scene { return }
    guard let sceneWindow = app.attachFoundationScene(scene, owner: owner, connectionOptions: connectionOptions) else { return }
    attachedWindowScene = scene
    window = sceneWindow
  }
  func sceneDidDisconnect(_ scene: UIScene) {
    guard let scene = scene as? UIWindowScene, scene === attachedWindowScene,
          let app = UIApplication.shared.delegate as? AppDelegate else { return }
    if app.disconnectFoundationScene(scene, owner: owner) { window = nil; attachedWindowScene = nil }
  }
  func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
    guard let scene = scene as? UIWindowScene, scene === attachedWindowScene,
          let app = UIApplication.shared.delegate as? AppDelegate else { return }
    app.openFoundationSceneURLs(URLContexts, scene: scene, owner: owner)
  }
  // Observe the actual UIKit scene callbacks without synthesizing duplicate
  // UIApplication notifications consumed by FoundationLifecycle/RN AppState.
  func sceneDidBecomeActive(_ scene: UIScene) { NSLog("FoundationScene lifecycle=active") }
  func sceneWillResignActive(_ scene: UIScene) { NSLog("FoundationScene lifecycle=inactive") }
  func sceneWillEnterForeground(_ scene: UIScene) { NSLog("FoundationScene lifecycle=foreground") }
  func sceneDidEnterBackground(_ scene: UIScene) { NSLog("FoundationScene lifecycle=background") }
}
