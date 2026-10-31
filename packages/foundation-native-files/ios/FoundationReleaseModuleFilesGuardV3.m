#import "FoundationReleaseModuleFilesGuardV3.h"
@interface FoundationReleaseFilesGuardOwnerV3 : NSObject
@end
@implementation FoundationReleaseFilesGuardOwnerV3
@end
static NSString *FRFG3App;
static BOOL (^FRFG3Managed)(void);
void FoundationReleaseModuleFilesConfigureV3(NSString *app, BOOL (^managed)(void)) {
  @synchronized(FoundationReleaseFilesGuardOwnerV3.class) {
    if (!app.length || !managed || FRFG3App && ![FRFG3App isEqual:app])
      @throw [NSException exceptionWithName:@"FoundationReleaseFiles"
                                     reason:@"E_RELEASE_FILES_HOST"
                                   userInfo:nil];
    if (!FRFG3App) {
      FRFG3App = [app copy];
      FRFG3Managed = [managed copy];
    }
  }
}
static BOOL FRFG3Owned(NSString *raw) {
  NSString *p = raw.lowercaseString;
  for (NSString *base in @[ @"installed/release", @"pointers/release", @"pointers/release-combos" ])
    if ([p isEqual:base] || [p hasPrefix:[base stringByAppendingString:@"/"]])
      return YES;
  for (NSString *prefix in
       @[ @"staging/modules-release-v3-", @"journals/release-v3-", @"quarantine/release-v3-" ])
    if ([p hasPrefix:prefix])
      return YES;
  return NO;
}
static BOOL FRFG3Enabled(void) {
  BOOL (^predicate)(void);
  @synchronized(FoundationReleaseFilesGuardOwnerV3.class) {
    predicate = FRFG3Managed;
  }
  return predicate && predicate();
}
BOOL FoundationReleaseModuleFilesHiddenRawV3(NSString *path) {
  return FRFG3Owned(path) && FRFG3Enabled();
}
void FoundationReleaseModuleFilesCheckRawV3(NSString *path, BOOL mutating) {
  if (!FRFG3Owned(path) && !(mutating && [path.lowercaseString hasPrefix:@"locks/rc-"]) &&
      !(mutating && [@[
          @"installed", @"pointers", @"staging", @"journals", @"quarantine", @"locks",
          @"locks/foundation-modules.lock"
        ] containsObject:path.lowercaseString]))
    return;
  if (FRFG3Enabled())
    @throw [NSException exceptionWithName:@"FoundationReleaseFiles"
                                   reason:@"E_RELEASE_V3_NATIVE_SCOPE_REQUIRED"
                                 userInfo:nil];
}
