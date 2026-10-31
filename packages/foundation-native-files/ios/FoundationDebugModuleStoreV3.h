#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/// Physical IO only. Native Debug owns and revalidates Scope and registered path policy.
@interface FoundationDebugModuleStoreV3 : NSObject
- (nullable id)withModuleAccess:(nullable NSString *)token
                           work:(id _Nullable (^)(dispatch_block_t assertHeld))work;
- (nullable id)withNamedAccess:(nullable NSString *)token
                  expectedName:(NSString *)expectedName
                          work:(id _Nullable (^)(dispatch_block_t assertHeld))work;
- (NSData *)readScriptBytes:(NSString *)path;
- (void)validateInventory:(NSDictionary *)registry;
- (void)cleanupAndVerifyRegistry:(NSDictionary *)registry record:(NSDictionary *)record;
- (nullable id)fileOperation:(NSString *)operation input:(NSDictionary *)input;
- (nullable id)fileOperation:(NSString *)operation
                       input:(NSDictionary *)input
               beforePublish:(dispatch_block_t)beforePublish;
- (nullable id)copyIntoStage:(NSString *)stage
                relativePath:(NSString *)relativePath
                       input:(NSInputStream *)input
                        size:(uint64_t)size
                      sha256:(NSString *)sha256
                  assertHeld:(dispatch_block_t)assertHeld
                     publish:(id _Nullable (^)(dispatch_block_t commit))publish;
@end
NS_ASSUME_NONNULL_END
