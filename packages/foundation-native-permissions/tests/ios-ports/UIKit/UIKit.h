#pragma once
#import <Foundation/Foundation.h>
typedef NS_ENUM(NSInteger,UIApplicationState){UIApplicationStateActive,UIApplicationStateInactive,UIApplicationStateBackground};
typedef NS_ENUM(NSInteger,UISceneActivationState){UISceneActivationStateForegroundActive,UISceneActivationStateForegroundInactive,UISceneActivationStateBackground};
@class UIWindow;
@interface UIView:NSObject @property(nonatomic,strong)UIWindow*window; @end
@interface UIViewController:NSObject @property(nonatomic,strong)UIView*view; @end
@interface UIWindow:NSObject @property(nonatomic,getter=isKeyWindow)BOOL keyWindow;@property(nonatomic,strong)UIViewController*rootViewController; @end
@interface UIScene:NSObject @property(nonatomic)UISceneActivationState activationState; @end
@interface UIWindowScene:UIScene @property(nonatomic,strong)NSArray<UIWindow*>*windows; @end
FOUNDATION_EXPORT NSString*const UIApplicationOpenSettingsURLString;
@interface UIApplication:NSObject
@property(nonatomic)UIApplicationState applicationState;
@property(nonatomic,strong)NSSet<UIScene*>*connectedScenes;
+(instancetype)sharedApplication;
-(void)openURL:(NSURL*)url options:(NSDictionary*)options completionHandler:(void(^)(BOOL))completion;
@end
FOUNDATION_EXPORT NSUInteger TestSettingsCalls;
FOUNDATION_EXPORT void TestFinishSettings(BOOL opened);
FOUNDATION_EXPORT void TestForeground(BOOL active,BOOL window);
