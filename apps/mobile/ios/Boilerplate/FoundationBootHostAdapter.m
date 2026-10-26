#import "FoundationBootHostAdapter.h"
#import "FoundationCandidateEnrollmentGate.h"
#import <FoundationNativeBoot/FoundationBootConfiguration.h>

@implementation FoundationBootHostAdapter
+ (void)configure {
  static dispatch_once_t once;
  dispatch_once(&once, ^{
    FoundationConfigureNativeBootPreflight(^{
      FoundationCandidateEnrollmentPreBootCheck();
    });
  });
}
@end
