#pragma once
#import <Foundation/Foundation.h>
@protocol FoundationResourceSessionAuthorityV3;
@interface FoundationImageHostAdapter : NSObject
+ (void)configure;
+ (void)configureWithAuthority:(id<FoundationResourceSessionAuthorityV3>)authority;
@end
