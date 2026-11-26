#import <Foundation/Foundation.h>

NS_ASSUME_NONNULL_BEGIN

typedef void (^FoundationCrashAnrReportHandler)(NSDictionary<NSString *, id> *report);

/**
 * iOS / macOS native crash, POSIX signal metadata, and main-thread Watchdog
 * stall detector with bounded redacted breadcrumbs and account-switch isolation.
 */
@interface FoundationCrashAnrHook : NSObject

@property(nonatomic, readonly) NSInteger sessionEpoch;
@property(nonatomic, readonly) NSUInteger maxBreadcrumbs;
@property(nonatomic, readonly) double stallThresholdMs;
@property(nonatomic, copy, nullable) NSString *activeTraceparent;

- (instancetype)initWithStallThresholdMs:(double)stallThresholdMs
                          maxBreadcrumbs:(NSUInteger)maxBreadcrumbs
                           reportHandler:(nullable FoundationCrashAnrReportHandler)reportHandler
    NS_DESIGNATED_INITIALIZER;

- (instancetype)init;

/// Chains NSUncaughtExceptionHandler and POSIX SIGSEGV/SIGABRT/SIGBUS metadata handlers.
- (void)installCrashHandlers;

/// Starts a background GCD Watchdog timer that pings the main queue.
- (void)startWatchdog;

/// Restores previous handlers and stops the Watchdog timer.
- (void)uninstall;

/// Adds a scrubbed breadcrumb to the fixed-capacity ring buffer.
- (void)addBreadcrumbWithCategory:(NSString *)category
                          message:(NSString *)message
                             data:(nullable NSDictionary<NSString *, id> *)data;

/// Returns an immutable snapshot of current breadcrumbs (oldest to newest).
- (NSArray<NSDictionary<NSString *, id> *> *)breadcrumbsSnapshot;

/// Wipes previous user breadcrumbs and transient crash/signal metadata,
/// advancing sessionEpoch so zero cross-account crash context leaks.
- (void)clearForUserSwitchEpoch:(NSInteger)epoch;

/// Deterministically evaluates a main-thread stall duration against stallThresholdMs.
/// Returns YES when a stall report was emitted.
- (BOOL)evaluateMainThreadStallMs:(double)elapsedMs;

/// Records a POSIX signal metadata snapshot (e.g., SIGSEGV, SIGABRT, SIGBUS)
/// and returns the scrubbed report dictionary.
- (NSDictionary<NSString *, id> *)recordSignalMetadata:(int)signalNumber;

/// Records an NSException crash envelope and returns the scrubbed report dictionary.
- (NSDictionary<NSString *, id> *)recordUncaughtException:(NSException *)exception;

/// Returns the last async-signal-safe recorded POSIX signal number (0 if none).
+ (int)lastRecordedSignalNumber;

@end

NS_ASSUME_NONNULL_END
