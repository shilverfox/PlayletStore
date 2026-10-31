#pragma once
#import "FoundationDebugHost.h"
FOUNDATION_EXPORT NSDictionary *FoundationDebugAsset(NSString *name);
FOUNDATION_EXPORT NSDictionary *FoundationDebugConfiguration(void);
FOUNDATION_EXPORT FoundationInstalledModulePolicyV3 *FoundationDebugInstalledPolicy(void);
FOUNDATION_EXPORT void FoundationDebugSnapshotChanged(NSDictionary *snapshot);
FOUNDATION_EXPORT void FoundationDebugRequireHost(void);
