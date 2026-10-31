#pragma once
#import "FoundationBootConfiguration.h"
#import <Foundation/Foundation.h>
#import <UIKit/UIKit.h>
#import <React/RCTBridgeModule.h>

@interface FoundationBootLedger : NSObject
+ (void)configureReleaseFailureJournal:(BOOL)enabled;
+ (NSDictionary *)beginHostBoot;
+ (NSDictionary *)snapshot;
// Holds Boot OS lock across the session transaction; callers then take session lock.
+ (id)withSessionGate:(NSString *)bootId work:(id (^)(void))work;
+ (id)withReleaseLaunchGate:(NSString *)bootId
                   scopeKey:(NSString *)scopeKey
                  releaseId:(NSString *)releaseId
                   launchId:(NSString *)launchId
                 generation:(NSNumber *)generation
                       work:(id (^)(void))work;
+ (NSDictionary *)prepareReload;
+ (NSDictionary *_Nullable)retryHostBoot:(NSString *)bootId error:(NSError **)error;
+ (UIViewController *)recoveryControllerWithRetry:(void (^)(void))retry;
// Fixed native display input only; retry eligibility remains BootMemory-owned.
+ (UIViewController *)recoveryControllerWithSnapshot:(NSDictionary *)snapshot
                                               retry:(void (^)(void))retry
    NS_SWIFT_NAME(recoveryController(snapshot:retry:));
@end
@interface FoundationBoot : NSObject <RCTBridgeModule>
@end
