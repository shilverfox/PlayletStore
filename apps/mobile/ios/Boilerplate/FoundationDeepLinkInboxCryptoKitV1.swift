import Foundation
import CryptoKit

// Private Objective-C ABI used only by the complete S1 validator TU. No RN
// registration, arbitrary caller nonce, key discovery, file or authority API.
@objc(FDIInboxCryptoKitV1)
final class FDIInboxCryptoKitV1: NSObject {
  @objc(sealActive:key:aad:error:)
  static func sealActive(_ plain: NSData, key: NSData, aad: NSData) throws -> NSData {
    guard key.length == 32 else { throw failure() }
    do {
      // The optional nonce argument is deliberately omitted: CryptoKit obtains
      // a fresh random nonce. No deterministic nonce input exists in production.
      let box = try AES.GCM.seal(plain as Data,
                                using: SymmetricKey(data: key as Data),
                                authenticating: aad as Data)
      guard let combined = box.combined else { throw failure() }
      return combined as NSData
    } catch { throw failure() }
  }

  @objc(openActive:key:aad:error:)
  static func openActive(_ sealed: NSData, key: NSData, aad: NSData) throws -> NSData {
    guard key.length == 32 else { throw failure() }
    do {
      return try AES.GCM.open(AES.GCM.SealedBox(combined: sealed as Data),
                              using: SymmetricKey(data: key as Data),
                              authenticating: aad as Data) as NSData
    } catch { throw failure() }
  }

  private static func failure() -> NSError {
    NSError(domain: "FoundationDeepLinkInboxCryptoV1", code: 1, userInfo: nil)
  }
}
