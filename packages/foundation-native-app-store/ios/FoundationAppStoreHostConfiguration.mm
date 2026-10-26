#import "FoundationAppStoreHostConfiguration.h"

static NSDictionary<NSString *, NSString *> *FoundationCopyAppStoreMap(NSDictionary<NSString *, NSString *> *source) {
  if (![source isKindOfClass:NSDictionary.class]) @throw [NSException exceptionWithName:@"E_INVALID_CONFIGURATION" reason:@"Native catalog must contain string maps" userInfo:nil];
  for (id key in source) {
    if (![key isKindOfClass:NSString.class] || ![source[key] isKindOfClass:NSString.class]) @throw [NSException exceptionWithName:@"E_INVALID_CONFIGURATION" reason:@"Native catalog must contain string maps" userInfo:nil];
  }
  return [[NSDictionary alloc] initWithDictionary:source copyItems:YES];
}
@implementation FoundationAppStoreHostConfiguration
- (instancetype)initWithScope:(NSDictionary<NSString *, NSString *> *)scope targets:(NSArray<NSDictionary<NSString *, NSString *> *> *)targets {
  if ((self = [super init])) {
    _scope = FoundationCopyAppStoreMap(scope);
    if (![targets isKindOfClass:NSArray.class]) @throw [NSException exceptionWithName:@"E_INVALID_CONFIGURATION" reason:@"Native targets must be an array" userInfo:nil];
    NSMutableArray *copied = [NSMutableArray arrayWithCapacity:targets.count];
    for (NSDictionary *target in targets) [copied addObject:FoundationCopyAppStoreMap(target)];
    _targets = [copied copy];
  }
  return self;
}
@end
static FoundationAppStoreHostConfiguration *FoundationAppStoreCurrentConfiguration;
static BOOL FoundationAppStoreConfigurationFrozen = NO;
void FoundationConfigureAppStore(FoundationAppStoreHostConfiguration *configuration) {
  if (![configuration isKindOfClass:FoundationAppStoreHostConfiguration.class]) @throw [NSException exceptionWithName:@"E_INVALID_CONFIGURATION" reason:@"Native configuration required" userInfo:nil];
  FoundationAppStoreHostConfiguration *copied = [[FoundationAppStoreHostConfiguration alloc] initWithScope:configuration.scope targets:configuration.targets];
  @synchronized(FoundationAppStoreHostConfiguration.class) {
    if (FoundationAppStoreConfigurationFrozen && (![FoundationAppStoreCurrentConfiguration.scope isEqual:copied.scope] || ![FoundationAppStoreCurrentConfiguration.targets isEqual:copied.targets])) @throw [NSException exceptionWithName:@"E_CONFIGURATION_FROZEN" reason:@"App store configuration is already frozen" userInfo:nil];
    FoundationAppStoreCurrentConfiguration = copied;
    FoundationAppStoreConfigurationFrozen = YES;
  }
}
FoundationAppStoreHostConfiguration *FoundationAppStoreConfigurationSnapshot(void) {
  @synchronized(FoundationAppStoreHostConfiguration.class) {
    if (!FoundationAppStoreCurrentConfiguration) FoundationAppStoreCurrentConfiguration = [[FoundationAppStoreHostConfiguration alloc] initWithScope:@{} targets:@[]];
    FoundationAppStoreConfigurationFrozen = YES;
    return FoundationAppStoreCurrentConfiguration;
  }
}
