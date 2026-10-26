#import <Foundation/Foundation.h>

// Owned no-Session test-consumer policy, never a main-host enrollment authority.
@interface FoundationFreshBootPolicy : NSObject
+ (void)check;
@end
