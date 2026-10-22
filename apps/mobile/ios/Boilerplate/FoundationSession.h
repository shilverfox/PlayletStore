#import <Foundation/Foundation.h>
#import <React/RCTBridgeModule.h>
NS_ASSUME_NONNULL_BEGIN
@interface FoundationSession : NSObject <RCTBridgeModule>
@end
// Objective-C ABI implemented by FoundationSessionCrypto.swift; no bridging-header changes required.
@interface FSSessionCrypto : NSObject
+ (NSData * _Nullable)seal:(NSData *)payload key:(NSData *)key aad:(NSData *)aad error:(NSError * _Nullable * _Nullable)error;
+ (NSData * _Nullable)open:(NSData *)ciphertext key:(NSData *)key aad:(NSData *)aad error:(NSError * _Nullable * _Nullable)error;
@end

NS_ASSUME_NONNULL_END
