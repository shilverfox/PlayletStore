// Objective-C++ primitive header. Swift underlying module imports only Foundation.
#if defined(__cplusplus)
#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
// Existing Objective-C ABI; implementation is the single Swift CryptoKit class.
@interface FSSessionCrypto : NSObject
+ (NSData * _Nullable)seal:(NSData *)payload key:(NSData *)key aad:(NSData *)aad error:(NSError * _Nullable * _Nullable)error;
+ (NSData * _Nullable)open:(NSData *)ciphertext key:(NSData *)key aad:(NSData *)aad error:(NSError * _Nullable * _Nullable)error;
@end
NS_ASSUME_NONNULL_END

#endif // __cplusplus
