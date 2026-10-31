#pragma once
#import <Foundation/Foundation.h>
#import <FoundationNativeSession/FoundationInstalledModulePolicyV3.h>
NS_ASSUME_NONNULL_BEGIN
/// Immutable native-only composition. Link the Bridge subspec only in Debug.
FOUNDATION_EXPORT void FoundationDebugConfigureHost(
    BOOL internalHost, FoundationInstalledModulePolicyV3 *installedPolicy,
    void (^snapshotChanged)(NSDictionary *snapshot));
FOUNDATION_EXPORT BOOL FoundationDebugHostAvailable(void);
NS_ASSUME_NONNULL_END
