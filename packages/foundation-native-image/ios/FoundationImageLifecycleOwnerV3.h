#pragma once
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <React/RCTBridgeModule.h>
#import <FoundationNativeStorage/ResourceSessionAuthorityV3.h>
NS_ASSUME_NONNULL_BEGIN
/// Native-only owner configured through FoundationImageHostConfiguration.
/// Producer identity and lifecycle decisions always come from NativeSession.
@interface FoundationImageLifecycleOwnerV3
    : NSObject <FoundationResourceDomainOwnerV3, NSURLSessionDataDelegate>
+ (instancetype)shared;
+ (BOOL)isManaged;
- (void)operation:(NSString *)operation
            input:(NSDictionary *)input
          resolve:(RCTPromiseResolveBlock)resolve
           reject:(RCTPromiseRejectBlock)reject;
- (void)renderView:(UIImageView *)view binding:(nullable NSDictionary *)binding;
- (void)invalidateRuntime;
@end
/// Private legacy owner adapter: holds the old native Image lock throughout work.
FOUNDATION_EXPORT id _Nullable FoundationImageWithLegacySnapshotV3(
    id _Nullable (^work)(NSDictionary *_Nullable snapshot));
NS_ASSUME_NONNULL_END
