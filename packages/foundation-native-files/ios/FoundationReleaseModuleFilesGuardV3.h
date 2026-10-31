#pragma once
#import <Foundation/Foundation.h>
NS_ASSUME_NONNULL_BEGIN
FOUNDATION_EXPORT void FoundationReleaseModuleFilesConfigureV3(NSString *applicationId,
                                                               BOOL (^managed)(void));
FOUNDATION_EXPORT void FoundationReleaseModuleFilesCheckRawV3(NSString *path, BOOL mutating);
FOUNDATION_EXPORT BOOL FoundationReleaseModuleFilesHiddenRawV3(NSString *path);
NS_ASSUME_NONNULL_END
