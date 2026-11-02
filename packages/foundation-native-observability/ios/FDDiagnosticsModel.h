#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT NSString *_Nullable FDJSON(id value);
FOUNDATION_EXPORT BOOL FDIdentifier(id value);
FOUNDATION_EXPORT NSString *_Nullable FDUUID(id value);
/** Internal pure normalization + private durable queue. No signal handlers or
 * OS payload persistence. */
@interface FDDiagnosticsStore : NSObject
- (nullable instancetype)initWithDirectory:(NSURL *)directory
                                     error:(NSError **)error;
- (void)close;
- (NSUInteger)epoch;
- (uint64_t)clearedThrough;
- (NSUInteger)rejectedCount;
- (BOOL)registerAssociation:(NSDictionary *)association error:(NSError **)error;
- (nullable NSDictionary *)associationForVersion:(NSString *)version
                                           build:(NSString *)build
                                           uuids:(NSSet<NSString *> *)uuids;
- (BOOL)acceptTree:(NSData *)tree
              kind:(NSString *)kind
           version:(NSString *)version
             build:(NSString *)build
        capturedAt:(uint64_t)at
          duration:(nullable NSNumber *)duration
         exception:(nullable NSString *)exception
     expectedEpoch:(NSUInteger)epoch
             error:(NSError **)error;
- (BOOL)acceptFrames:(NSArray *)frames
         association:(NSDictionary *)association
              source:(NSString *)source
                kind:(NSString *)kind
          capturedAt:(uint64_t)at
       expectedEpoch:(NSUInteger)epoch
               error:(NSError **)error;
- (NSString *)pending:(NSUInteger)limit;
- (BOOL)acknowledge:(NSString *)reportId error:(NSError **)error;
- (NSUInteger)clear:(uint64_t)now error:(NSError **)error;
@end
NS_ASSUME_NONNULL_END
