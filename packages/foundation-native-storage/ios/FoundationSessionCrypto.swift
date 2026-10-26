import Foundation
import CryptoKit

/// Session envelopes are encrypted before entering Keychain. Installation material never crosses RN.
@objc(FSSessionCrypto)
final class FSSessionCrypto: NSObject {
  @objc(seal:key:aad:error:)
  static func seal(_ payload: NSData, key: NSData, aad: NSData) throws -> NSData {
    guard key.length == 32 else { throw NSError(domain: "FoundationSession", code: 1) }
    let box = try AES.GCM.seal(payload as Data, using: SymmetricKey(data: key as Data), authenticating: aad as Data)
    guard let combined = box.combined else { throw NSError(domain: "FoundationSession", code: 1) }
    return combined as NSData
  }

  @objc(open:key:aad:error:)
  static func open(_ ciphertext: NSData, key: NSData, aad: NSData) throws -> NSData {
    guard key.length == 32 else { throw NSError(domain: "FoundationSession", code: 1) }
    return try AES.GCM.open(AES.GCM.SealedBox(combined: ciphertext as Data), using: SymmetricKey(data: key as Data), authenticating: aad as Data) as NSData
  }
}
