#import "FoundationDebugModuleFilesGuardV3Internal.h"
@interface FoundationDebugModuleFilesGuardOwnerV3 : NSObject
@end
@implementation FoundationDebugModuleFilesGuardOwnerV3
@end
static NSString *FDMFGV3App;
static BOOL (^FDMFGV3Uses)(void);
void FoundationDebugModuleFilesConfigureV3(NSString *applicationId, BOOL (^usesSchema3)(void)) {
  if (![applicationId isKindOfClass:NSString.class] || !applicationId.length || !usesSchema3)
    @throw [NSException exceptionWithName:@"FoundationDebugFiles"
                                   reason:@"E_DEBUG_FILES_HOST"
                                 userInfo:nil];
  @synchronized(FoundationDebugModuleFilesGuardOwnerV3.class) {
    if (FDMFGV3App) {
      if (![FDMFGV3App isEqual:applicationId])
        @throw [NSException exceptionWithName:@"FoundationDebugFiles"
                                       reason:@"E_DEBUG_FILES_HOST"
                                     userInfo:nil];
      return;
    }
    FDMFGV3App = [applicationId copy];
    FDMFGV3Uses = [usesSchema3 copy];
  }
}
void FoundationDebugModuleFilesCheckRawV3(NSString *path, BOOL mutating) {
  if (![path isKindOfClass:NSString.class])
    return;
  path = path.lowercaseString;
  BOOL debug = [path isEqual:@"installed/debug"] || [path hasPrefix:@"installed/debug/"] ||
               [path isEqual:@"pointers/debug"] || [path hasPrefix:@"pointers/debug/"] ||
               [path hasPrefix:@"staging/modules-debug-"] || [path hasPrefix:@"journals/debug-"] ||
               [path hasPrefix:@"quarantine/debug-"];
  BOOL ancestor = mutating && [@[
                    @"installed", @"pointers", @"staging", @"journals", @"quarantine", @"locks",
                    @"locks/foundation-modules.lock"
                  ] containsObject:path];
  if (!debug && !ancestor)
    return;
  BOOL (^predicate)(void);
  @synchronized(FoundationDebugModuleFilesGuardOwnerV3.class) {
    predicate = FDMFGV3Uses;
  }
  if (predicate && predicate())
    @throw [NSException exceptionWithName:@"FoundationDebugFiles"
                                   reason:@"E_DEBUG_V3_NATIVE_SCOPE_REQUIRED"
                                 userInfo:nil];
}

BOOL FoundationDebugModuleFilesHiddenRawV3(NSString *path) {
  if (![path isKindOfClass:NSString.class])
    return NO;
  path = path.lowercaseString;
  BOOL debug = [path isEqual:@"installed/debug"] || [path hasPrefix:@"installed/debug/"] ||
               [path isEqual:@"pointers/debug"] || [path hasPrefix:@"pointers/debug/"] ||
               [path hasPrefix:@"staging/modules-debug-"] || [path hasPrefix:@"journals/debug-"] ||
               [path hasPrefix:@"quarantine/debug-"];
  BOOL (^predicate)(void);
  @synchronized(FoundationDebugModuleFilesGuardOwnerV3.class) {
    predicate = FDMFGV3Uses;
  }
  return debug && predicate && predicate();
}
