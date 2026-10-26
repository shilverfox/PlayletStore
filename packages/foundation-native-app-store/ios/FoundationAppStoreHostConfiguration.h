#pragma once
#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN
/** Deep immutable string-only catalog supplied by trusted native initialization. */
@interface FoundationAppStoreHostConfiguration : NSObject
@property(nonatomic, copy, readonly) NSDictionary<NSString *, NSString *> *scope;
@property(nonatomic, copy, readonly) NSArray<NSDictionary<NSString *, NSString *> *> *targets;
- (instancetype)initWithScope:(NSDictionary<NSString *, NSString *> *)scope
                     targets:(NSArray<NSDictionary<NSString *, NSString *> *> *)targets;
@end
/** First configure/read/module initialization freezes policy. Same values are idempotent. */
FOUNDATION_EXPORT void FoundationConfigureAppStore(FoundationAppStoreHostConfiguration *configuration);
/** Reading freezes the default empty catalog. Not a JS bridge method. */
FOUNDATION_EXPORT FoundationAppStoreHostConfiguration *FoundationAppStoreConfigurationSnapshot(void);
NS_ASSUME_NONNULL_END
