import Foundation

// The scene owns presentation; Boot remains the native authority for admission.
// All mutations run on UIKit's main thread. This state never stores credentials.
final class FoundationSceneHostState {
  enum Phase { case unprepared, prepared, running, recovery }
  enum Connection { case attached, duplicate, rejected }
  struct RetryToken: Equatable {
    let recoveryEpoch: UInt64
    let attachmentGeneration: UInt64
    let owner: String
  }
  private(set) var phase: Phase = .unprepared
  private(set) var activeOwner: String?
  private(set) var recoveryEpoch: UInt64 = 0
  private var attachmentGeneration: UInt64 = 0

  func prepare(recoveryRequired: Bool) -> Bool {
    precondition(Thread.isMainThread)
    guard phase == .unprepared else { return false }
    phase = recoveryRequired ? .recovery : .prepared
    if recoveryRequired { recoveryEpoch &+= 1 }
    return true
  }
  func connect(owner: String) -> Connection {
    precondition(Thread.isMainThread)
    guard phase != .unprepared else { return .rejected }
    if let current = activeOwner { return current == owner ? .duplicate : .rejected }
    activeOwner = owner
    attachmentGeneration &+= 1
    return .attached
  }
  func disconnect(owner: String) -> Bool {
    precondition(Thread.isMainThread)
    guard activeOwner == owner else { return false }
    activeOwner = nil
    attachmentGeneration &+= 1
    return true
  }
  // Return whether the previously running RN instance must be invalidated.
  func enterRecovery() -> Bool {
    precondition(Thread.isMainThread)
    let invalidate = phase == .running
    phase = .recovery
    recoveryEpoch &+= 1
    return invalidate
  }
  func beginReactNative() -> Bool {
    precondition(Thread.isMainThread)
    guard phase == .prepared, activeOwner != nil else { return false }
    phase = .running
    return true
  }
  func retryToken() -> RetryToken? {
    guard phase == .recovery, let owner = activeOwner else { return nil }
    return RetryToken(recoveryEpoch: recoveryEpoch, attachmentGeneration: attachmentGeneration, owner: owner)
  }
  func isCurrentRetry(_ token: RetryToken) -> Bool { return retryToken() == token }
  func acceptSuccessfulNativeRetry(_ token: RetryToken) -> Bool {
    precondition(Thread.isMainThread)
    guard isCurrentRetry(token) else { return false }
    phase = .prepared
    recoveryEpoch &+= 1
    return true
  }
  func permitsDeveloperURL(internalHost: Bool) -> Bool {
    return internalHost && activeOwner != nil && (phase == .prepared || phase == .running)
  }
}
