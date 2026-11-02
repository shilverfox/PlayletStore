#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
/** Trusted native host only. No JavaScript method can enable collectors or
 * change build association. */
@interface FoundationDiagnosticsHost : NSObject
+ (BOOL)configureEnabled:(BOOL)enabled
                 context:(nullable NSDictionary *)context
                   error:(NSError **)error;
+ (void)shutdown;
+ (NSString *)getStatus;
+ (NSString *)readPending:(NSUInteger)limit;
+ (NSString *)acknowledge:(NSString *)reportId;
+ (NSString *)clear;
@end
NS_ASSUME_NONNULL_END
