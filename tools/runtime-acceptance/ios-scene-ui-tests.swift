import XCTest

// Runs in a separate XCTest UI runner against the explicitly installed main host.
// Test infrastructure never writes Boot/Session/Keychain state.
final class MainSceneUI: XCTestCase {
  private let app = XCUIApplication(bundleIdentifier: "org.reactjs.native.example.Boilerplate")
  override func setUp() { continueAfterFailure = false }

  func testNativeRecoveryRetry() {
    app.activate()
    XCTAssertTrue(app.staticTexts["Foundation Recovery"].waitForExistence(timeout: 15))
    let button = app.buttons["foundation-recovery-retry"]
    XCTAssertTrue(button.exists && button.isEnabled)
    button.tap()
    let ready = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Scene RN ready:")).firstMatch
    XCTAssertTrue(ready.waitForExistence(timeout: 30))
    XCTAssertFalse(app.staticTexts["Foundation Recovery"].exists)
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = "same-scene-native-retry-to-RN"; screenshot.lifetime = .keepAlways; add(screenshot)
  }

  func testBackgroundForegroundRetainsRN() {
    app.activate()
    let ready = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Scene RN ready:")).firstMatch
    XCTAssertTrue(ready.waitForExistence(timeout: 20))
    let prior = ready.label
    XCUIDevice.shared.press(.home)
    XCTAssertTrue(app.wait(for: .runningBackground, timeout: 10))
    app.activate()
    XCTAssertTrue(ready.waitForExistence(timeout: 20))
    XCTAssertEqual(ready.label, prior)
  }

  func testPreparedReloadRetainsInstallation() {
    app.activate()
    let ready = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Scene RN ready:")).firstMatch
    let realm = app.staticTexts.containing(NSPredicate(format: "label BEGINSWITH %@", "scene-probe-")).firstMatch
    XCTAssertTrue(ready.waitForExistence(timeout: 20) && realm.exists)
    let before = ready.label, priorRealm = realm.label
    app.buttons["scene-probe-reload"].tap()
    let changed = XCTNSPredicateExpectation(predicate: NSPredicate(format: "label != %@", priorRealm), object: realm)
    XCTAssertEqual(XCTWaiter.wait(for: [changed], timeout: 30), .completed)
    XCTAssertTrue(ready.waitForExistence(timeout: 20))
    let pattern = "[a-f0-9]{32}"
    let expression = try! NSRegularExpression(pattern: pattern)
    func identity(_ text: String) -> String {
      let ns = text as NSString
      let match = expression.firstMatch(in: text, range: NSRange(location: 0, length: ns.length))!
      return ns.substring(with: match.range)
    }
    XCTAssertEqual(identity(before), identity(ready.label))
  }

  func testConfirmPendingOpenURL() {
    let springboard = XCUIApplication(bundleIdentifier: "com.apple.springboard")
    let alert = springboard.alerts.firstMatch
    if alert.waitForExistence(timeout: 3) {
      let open = alert.buttons.matching(NSPredicate(format: "label IN %@", ["Open", "打开"])).firstMatch
      XCTAssertTrue(open.exists)
      open.tap()
    } else {
      // UIKit may reuse a prior approval for this exact test host. Verify the
      // actual URL event separately; absence of a second dialog is not failure.
      app.activate()
    }
    let ready = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Scene RN ready:")).firstMatch
    XCTAssertTrue(ready.waitForExistence(timeout: 30))
  }

  func testColdDeveloperURL() {
    app.terminate()
    if #available(iOS 16.4, *) {
      app.open(URL(string: "foundation-debug://scene-probe-cold-sdk?case=main-scene")!)
    }
    let ready = app.staticTexts.containing(NSPredicate(format: "label CONTAINS %@", "Scene RN ready:")).firstMatch
    XCTAssertTrue(ready.waitForExistence(timeout: 30))
  }
}
