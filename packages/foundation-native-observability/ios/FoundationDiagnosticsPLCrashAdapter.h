#import <Foundation/Foundation.h>
@class PLCrashReporter;
NS_ASSUME_NONNULL_BEGIN
/** Optional subspec only. Host owns reporter installation and its raw-spool
 * policy. */
@interface FoundationDiagnosticsPLCrashAdapter : NSObject
+ (void)attachHostOwnedReporter:(PLCrashReporter *)reporter
    purgeAfterDurableAcceptance:(BOOL)authorized;
+ (void)detach;
/** Finite {accepted,purged,reason}; never includes raw crash data or error
 * messages. */
+ (NSDictionary *)consumePending;
@end
NS_ASSUME_NONNULL_END
