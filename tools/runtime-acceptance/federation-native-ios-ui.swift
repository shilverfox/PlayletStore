import XCTest

// Drives the unmodified, installed CLI-generated application. No app API mocks.
final class FederationIOSUI: XCTestCase {
  func testOriginalRemote() throws {
    continueAfterFailure = false
    let env = ProcessInfo.processInfo.environment
    let identity = try XCTUnwrap(env["FEDERATION_APPLICATION_ID"])
    let stage = try XCTUnwrap(env["FEDERATION_STAGE"])
    let app = XCUIApplication(bundleIdentifier: identity)
    app.activate()
    XCTAssertTrue(app.staticTexts["Connectivity consumer"].waitForExistence(timeout: 30))
    let state = app.staticTexts.matching(NSPredicate(format: "label CONTAINS %@", "\"kind\": \"state\"")).firstMatch
    XCTAssertTrue(state.waitForExistence(timeout: 30), app.debugDescription)
    let data = try XCTUnwrap(state.label.data(using: .utf8))
    let observation = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(observation["kind"] as? String, "state")
    let snapshot = try XCTUnwrap(observation["state"] as? [String: Any])
    XCTAssertEqual(snapshot["schemaVersion"] as? Int, 1)
    XCTAssertFalse(try XCTUnwrap(snapshot["realmId"] as? String).isEmpty)
    let button = app.buttons["Load local remote"]
    XCTAssertTrue(button.waitForExistence(timeout: 15))
    button.tap()
    let success = app.staticTexts["Local remote loaded: public Core constructors are shared"]
    XCTAssertTrue(success.waitForExistence(timeout: 45), app.debugDescription)
    let row: [String: Any] = ["applicationId": identity, "stage": stage, "observation": observation, "sharedCoreConstructorsAndScope": true]
    print("FEDERATION_ORIGINAL_IOS_UI " + String(data: try JSONSerialization.data(withJSONObject: row, options: [.sortedKeys]), encoding: .utf8)!)
    let screenshot = XCTAttachment(screenshot: app.screenshot())
    screenshot.name = identity + "-" + stage
    screenshot.lifetime = .keepAlways
    add(screenshot)
    let tree = XCTAttachment(string: app.debugDescription)
    tree.name = "original-accessibility-hierarchy"
    tree.lifetime = .keepAlways
    add(tree)
  }
}
