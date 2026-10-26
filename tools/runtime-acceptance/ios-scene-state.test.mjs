import test from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import path from "node:path";

test(
  "actual production Swift scene admission handles one owner, recovery before attachment, retained reconnect and stale retries",
  { skip: process.platform !== "darwin" },
  () => {
    const work = mkdtempSync(path.join(tmpdir(), "foundation-scene-state-"));
    try {
      writeFileSync(
        path.join(work, "main.swift"),
        `import Foundation
func check(_ value: @autoclosure () -> Bool, _ label: String) { if !value() { fatalError(label) } }
let healthy = FoundationSceneHostState()
check(!healthy.beginReactNative(), "no JS before native preparation")
check(healthy.connect(owner: "a") == .rejected, "no scene before preparation")
check(healthy.prepare(recoveryRequired: false), "prepare once")
check(!healthy.prepare(recoveryRequired: true), "cannot repeat Boot preparation")
check(!healthy.beginReactNative(), "no JS without attached window owner")
check(healthy.connect(owner: "a") == .attached, "first owner")
check(healthy.connect(owner: "a") == .duplicate, "duplicate callback is idempotent")
check(healthy.connect(owner: "b") == .rejected, "reject second live owner")
check(!healthy.permitsDeveloperURL(internalHost: false), "Production cold URL denied")
check(healthy.permitsDeveloperURL(internalHost: true), "internal cold URL admitted")
check(healthy.beginReactNative(), "healthy native admission starts once")
check(!healthy.beginReactNative(), "no duplicate RN start")
check(!healthy.disconnect(owner: "b"), "stale disconnect cannot detach current owner")
check(healthy.disconnect(owner: "a"), "disconnect current owner")
check(!healthy.permitsDeveloperURL(internalHost: true), "detached owner cannot receive URL")
check(healthy.phase == .running, "disconnect preserves RN realm")
check(healthy.connect(owner: "b") == .attached, "disconnected window transfers to next connection")
check(!healthy.beginReactNative(), "reconnect cannot recreate RN/session/Boot")
check(!healthy.disconnect(owner: "a"), "old owner cannot disconnect replacement")
check(healthy.enterRecovery(), "running recovery invalidates exactly one instance")
let stale = healthy.retryToken()!
check(!healthy.permitsDeveloperURL(internalHost: true), "recovery denies links")
check(!healthy.enterRecovery(), "repeated recovery never invalidates dormant replacement")
check(!healthy.acceptSuccessfulNativeRetry(stale), "old recovery UI cannot revive realm")
let beforeDisconnect = healthy.retryToken()!
check(healthy.disconnect(owner: "b"), "recovery detach")
check(!healthy.isCurrentRetry(beforeDisconnect), "detached retry invalid")
check(healthy.connect(owner: "b") == .attached, "same owner reconnect")
check(!healthy.isCurrentRetry(beforeDisconnect), "same owner reconnect generation invalidates old UI")
let retry = healthy.retryToken()!
check(healthy.acceptSuccessfulNativeRetry(retry), "only successful native gate admits current token")
check(!healthy.acceptSuccessfulNativeRetry(retry), "retry token is single-use")
check(healthy.beginReactNative(), "retry starts current instance once")
check(!healthy.beginReactNative(), "repeated retry cannot duplicate start")
let early = FoundationSceneHostState()
check(early.prepare(recoveryRequired: false), "early preparation")
check(!early.enterRecovery(), "recovery before connection has no RN to destroy")
check(early.retryToken() == nil, "no UI retry before scene")
check(!early.beginReactNative(), "early failure cannot run JS")
check(early.connect(owner: "scene") == .attached, "recovery connects native window")
check(early.phase == .recovery && early.retryToken() != nil, "deferred recovery UI has a valid owner")
let coldRecovery = FoundationSceneHostState()
check(coldRecovery.prepare(recoveryRequired: true), "cold Boot recovery")
check(coldRecovery.connect(owner: "cold") == .attached, "cold recovery owner")
check(!coldRecovery.beginReactNative() && !coldRecovery.permitsDeveloperURL(internalHost: true), "cold recovery blocks RN and links")
print("PASS actual production scene state: ownership, early recovery, retained realm, one-shot/stale retry, URL admission")
`,
      );
      const compile = spawnSync(
        "xcrun",
        [
          "swiftc",
          "-O",
          "apps/mobile/ios/Boilerplate/FoundationSceneHostState.swift",
          path.join(work, "main.swift"),
          "-o",
          path.join(work, "scene-state"),
        ],
        { encoding: "utf8" },
      );
      assert.equal(compile.status, 0, compile.stderr);
      const run = spawnSync(path.join(work, "scene-state"), [], {
        encoding: "utf8",
        timeout: 10000,
      });
      assert.equal(run.status, 0, run.stderr);
      assert.match(run.stdout, /^PASS actual production scene state/);
    } finally {
      rmSync(work, { recursive: true, force: true });
    }
  },
);
