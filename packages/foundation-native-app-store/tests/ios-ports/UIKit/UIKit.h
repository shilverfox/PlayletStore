#pragma once
#import <Foundation/Foundation.h>
typedef NS_ENUM(NSInteger,UIApplicationState){UIApplicationStateActive,UIApplicationStateInactive,UIApplicationStateBackground};
@interface UIApplication:NSObject
@property(nonatomic)UIApplicationState applicationState;
+(instancetype)sharedApplication;
-(void)openURL:(NSURL*)url options:(NSDictionary*)options completionHandler:(void(^)(BOOL))completion;
@end
FOUNDATION_EXPORT NSUInteger TestOpenCalls;
FOUNDATION_EXPORT NSURL *TestLastURL;
FOUNDATION_EXPORT BOOL TestThrow;
FOUNDATION_EXPORT void TestFinish(BOOL accepted);
