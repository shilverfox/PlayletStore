#pragma once

#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

/// PlayletStore iOS host capability bootstrapper:
/// - Installs uncaught NSException & main-thread ANR watchdog hooks idempotently.
/// - Declares the registered PlayletStore native view managers.
@interface PlayletNativeCapabilities : NSObject

/// Idempotently chains NSUncaughtExceptionHandler and starts a background GCD
/// main-thread stall watchdog.
+ (void)installCrashAndAnrHooks;

/// Returns whether crash and ANR hooks are currently installed.
+ (BOOL)isInstalled;

/// Returns the list of native view manager names registered for PlayletStore.
+ (NSArray<NSString *> *)registeredNativeViewManagers;

/// Restores the prior uncaught exception handler and stops the watchdog timer (tests only).
+ (void)resetForTesting;

@end

NS_ASSUME_NONNULL_END
