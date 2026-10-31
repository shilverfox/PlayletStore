#pragma once
#import <Foundation/Foundation.h>
@class FoundationStorageLifecycleOwnerV3;
@interface FoundationFilesHostAdapter : NSObject
+ (void)configure;
+ (void)configureWithStorageOwner:(FoundationStorageLifecycleOwnerV3 *)owner;
@end
