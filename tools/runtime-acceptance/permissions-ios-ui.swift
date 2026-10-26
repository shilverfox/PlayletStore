import XCTest

// A separate XCTest runner drives the owned app. No permission APIs are mocked.
final class PermissionsIOSUI: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "org.example.permissionsconsumer")
  private var endpoint: String { ProcessInfo.processInfo.environment["PERMISSIONS_COLLECTOR"]! }
  override func setUp() { continueAfterFailure = false }

  private func records() -> [[String: Any]] {
    let semaphore = DispatchSemaphore(value: 0)
    var result: [[String: Any]] = []
    URLSession.shared.dataTask(with: URL(string: endpoint)!) { data, _, _ in
      if let data = data, let decoded = try? JSONSerialization.jsonObject(with: data) as? [[String: Any]] { result = decoded }
      semaphore.signal()
    }.resume()
    _ = semaphore.wait(timeout: .now() + 5)
    return result
  }
  @discardableResult
  private func waitEvent(_ description: String, after: Int = 0, timeout: TimeInterval = 20, _ predicate: ([String: Any]) -> Bool) -> [String: Any] {
    let deadline = Date().addingTimeInterval(timeout)
    repeat {
      if let value = records().dropFirst(after).first(where: predicate) { return value }
      Thread.sleep(forTimeInterval: 0.1)
    } while Date() < deadline
    XCTFail("Missing actual RN event: " + description)
    return [:]
  }
  private func tap(_ id: String) {
    let button = app.buttons["permissions-" + id]
    XCTAssertTrue(button.waitForExistence(timeout: 15), id)
    button.tap()
  }
  private func actionEnd(_ action: String, after: Int) -> [String: Any] {
    waitEvent(action, after: after) { ($0["kind"] as? String) == "end" && ($0["action"] as? String) == action }
  }
  private func verifyMount() {
    app.activate()
    XCTAssertTrue(app.buttons["permissions-status"].waitForExistence(timeout: 20))
    let mounted = waitEvent("four real native methods") { ($0["kind"] as? String) == "mounted" }
    XCTAssertEqual(mounted["hermes"] as? Bool, true)
    let methods = mounted["nativeMethods"] as? [String: Bool]
    XCTAssertEqual(methods, ["getStatus": true, "request": true, "cancel": true, "openSettings": true])
    let cancel = waitEvent("actual raw native cancel") { ($0["kind"] as? String) == "ios-raw-cancel" }
    XCTAssertEqual(cancel["value"] as? Bool, false)
  }
  private func commonFlow(camera: Bool) {
    verifyMount()
    var cursor = records().count
    tap("status")
    let initial = actionEnd("status", after: cursor)
    let status = initial["value"] as? [String: Any]
    XCTAssertEqual(status?["permission"] as? String, "camera")
    if !camera { XCTAssertEqual(status?["status"] as? String, "unavailable") }
    cursor = records().count
    tap("request")
    if camera {
      if status?["canRequest"] as? Bool == true {
        let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
        let alert = springboard.alerts.firstMatch
        if alert.waitForExistence(timeout: 3) {
          XCTAssertTrue(alert.label.localizedCaseInsensitiveContains("camera") || alert.label.contains("相机"))
          let deny = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Don’t Allow", "Don't Allow", "不允许"])).firstMatch
          XCTAssertTrue(deny.exists); deny.tap()
        }
      }
      let response = actionEnd("request", after: cursor)
      XCTAssertNotNil(response["value"] as? [String: Any])
    } else {
      let error = waitEvent("Production request unavailable", after: cursor) { ($0["kind"] as? String) == "error" && ($0["action"] as? String) == "request" }
      XCTAssertEqual(error["error"] as? String, "E_UNAVAILABLE")
    }
    cursor = records().count; tap("cancel")
    let cancel = waitEvent("no active SDK cancellation", after: cursor) { ($0["kind"] as? String) == "cancel" }
    XCTAssertEqual(cancel["cancelled"] as? Bool, false)
    cursor = records().count; tap("immediate-cancel")
    let immediate = waitEvent("SDK cancellation before dispatch", after: cursor) { ($0["kind"] as? String) == "immediate-cancel" }
    XCTAssertEqual(immediate["cancelled"] as? Bool, true)
    XCTAssertEqual(actionEnd("request", after: cursor)["error"] as? String, "E_CANCELLED")

    cursor = records().count
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
    app.activate()
    _ = waitEvent("actual OS background", after: cursor) { ($0["kind"] as? String) == "app-state" && ($0["state"] as? String) == "background" }
    _ = waitEvent("actual OS foreground", after: cursor) { ($0["kind"] as? String) == "app-state" && ($0["state"] as? String) == "active" }
    cursor = records().count; tap("settings")
    if camera {
      let settings = XCUIApplication(bundleIdentifier: "com.apple.Preferences")
      XCTAssertTrue(settings.wait(for: .runningForeground, timeout: 15))
      XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
      app.activate()
      XCTAssertEqual((actionEnd("settings", after: cursor)["value"] as? [String: Any])?["opened"] as? Bool, true)
    } else {
      let error = waitEvent("Production settings unavailable", after: cursor) { ($0["kind"] as? String) == "error" && ($0["action"] as? String) == "settings" }
      XCTAssertEqual(error["error"] as? String, "E_UNAVAILABLE")
      XCTAssertEqual(app.state, .runningForeground)
    }
    cursor = records().count; tap("dispose")
    _ = waitEvent("SDK disposed", after: cursor) { ($0["kind"] as? String) == "provider-disposed" }
    tap("status")
    let disposed = waitEvent("disposed API rejected", after: cursor) { ($0["kind"] as? String) == "error" && ($0["action"] as? String) == "status" }
    XCTAssertEqual(disposed["error"] as? String, "E_DISPOSED")
    cursor = records().count; tap("new-provider")
    _ = waitEvent("fresh SDK provider", after: cursor) { ($0["kind"] as? String) == "provider-created" }
    tap("status"); _ = actionEnd("status", after: cursor)
    let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = camera ? "camera-sdk-new-provider" : "production-sdk-new-provider"; shot.lifetime = .keepAlways; add(shot)
  }
  func testDefaultFlow() { commonFlow(camera: false) }
  func testCameraFlow() { commonFlow(camera: true) }
  func testColdStatus() {
    verifyMount(); let cursor = records().count; tap("status"); _ = actionEnd("status", after: cursor)
    let shot = XCTAttachment(screenshot: app.screenshot()); shot.name = "cold-native-sdk-status"; shot.lifetime = .keepAlways; add(shot)
  }
}
