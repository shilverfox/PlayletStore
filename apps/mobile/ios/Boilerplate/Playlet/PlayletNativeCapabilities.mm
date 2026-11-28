#import "PlayletNativeCapabilities.h"

#include <atomic>
#include <dispatch/dispatch.h>
#include <mutex>

namespace {

constexpr uint64_t kAnrThresholdNs = 5ULL * NSEC_PER_SEC;
constexpr uint64_t kWatchdogPollIntervalNs = 1ULL * NSEC_PER_SEC;

std::mutex gCapabilitiesMutex;
bool gInstalled = false;
NSUncaughtExceptionHandler *gPreviousExceptionHandler = nullptr;
dispatch_source_t gWatchdogTimer = nullptr;
dispatch_queue_t gWatchdogQueue = nullptr;

std::atomic<uint64_t> gLastHeartbeatAckNs{0};
std::atomic<bool> gHeartbeatPending{false};
std::atomic<bool> gStallReported{false};

uint64_t MonotonicNowNs(void) {
  return dispatch_time(DISPATCH_TIME_NOW, 0);
}

NSString *ScrubInlineSecrets(NSString *input) {
  if (input.length == 0) {
    return @"";
  }
  static NSRegularExpression *regex = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    regex = [NSRegularExpression
        regularExpressionWithPattern:@"(Bearer\\s+\\S+|\\b(?:at|rt)_[A-Za-z0-9._-]+\\b)"
                             options:NSRegularExpressionCaseInsensitive
                               error:nil];
  });
  if (regex == nil) {
    return input;
  }
  return [regex stringByReplacingMatchesInString:input
                                         options:0
                                           range:NSMakeRange(0, input.length)
                                    withTemplate:@"[REDACTED]"];
}

void PlayletUncaughtExceptionHandler(NSException *exception) {
  NSUncaughtExceptionHandler *prior = nullptr;
  {
    std::lock_guard<std::mutex> lock(gCapabilitiesMutex);
    prior = gPreviousExceptionHandler;
  }
  NSString *name = exception.name ?: @"NSException";
  NSString *reason = ScrubInlineSecrets(exception.reason ?: @"");
  NSLog(@"[PlayletNativeCapabilities] native_crash name=%@ reason=%@", name, reason);
  if (prior != nullptr) {
    prior(exception);
  }
}

void StartAnrWatchdogLocked(void) {
  if (gWatchdogTimer != nullptr) {
    return;
  }
  gWatchdogQueue = dispatch_queue_create("com.boilerplate.playlet.anr-watchdog",
                                         DISPATCH_QUEUE_SERIAL);
  gLastHeartbeatAckNs.store(MonotonicNowNs(), std::memory_order_relaxed);
  gHeartbeatPending.store(false, std::memory_order_relaxed);
  gStallReported.store(false, std::memory_order_relaxed);

  dispatch_source_t timer =
      dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, gWatchdogQueue);
  dispatch_source_set_timer(timer,
                            dispatch_time(DISPATCH_TIME_NOW, (int64_t)kWatchdogPollIntervalNs),
                            kWatchdogPollIntervalNs,
                            100ULL * NSEC_PER_MSEC);
  dispatch_source_set_event_handler(timer, ^{
    const uint64_t now = MonotonicNowNs();
    bool expectedPending = false;
    if (gHeartbeatPending.compare_exchange_strong(expectedPending, true,
                                                  std::memory_order_acq_rel)) {
      gLastHeartbeatAckNs.store(now, std::memory_order_relaxed);
      dispatch_async(dispatch_get_main_queue(), ^{
        gLastHeartbeatAckNs.store(MonotonicNowNs(), std::memory_order_relaxed);
        gHeartbeatPending.store(false, std::memory_order_release);
        gStallReported.store(false, std::memory_order_relaxed);
      });
    } else {
      const uint64_t lastAck = gLastHeartbeatAckNs.load(std::memory_order_relaxed);
      if (now >= lastAck && (now - lastAck) >= kAnrThresholdNs) {
        bool expectedReported = false;
        if (gStallReported.compare_exchange_strong(expectedReported, true,
                                                   std::memory_order_acq_rel)) {
          const unsigned long long blockedMs =
              (unsigned long long)((now - lastAck) / NSEC_PER_MSEC);
          NSLog(@"[PlayletNativeCapabilities] anr_watchdog blockedMs=%llu thresholdMs=5000",
                blockedMs);
        }
      }
    }
  });
  gWatchdogTimer = timer;
  dispatch_resume(timer);
}

}  // namespace

@implementation PlayletNativeCapabilities

+ (void)installCrashAndAnrHooks {
  std::lock_guard<std::mutex> lock(gCapabilitiesMutex);
  if (gInstalled) {
    return;
  }
  gPreviousExceptionHandler = NSGetUncaughtExceptionHandler();
  NSSetUncaughtExceptionHandler(&PlayletUncaughtExceptionHandler);
  StartAnrWatchdogLocked();
  gInstalled = true;
}

+ (BOOL)isInstalled {
  std::lock_guard<std::mutex> lock(gCapabilitiesMutex);
  return gInstalled ? YES : NO;
}

+ (NSArray<NSString *> *)registeredNativeViewManagers {
  return @[ @"FoundationVideoView", @"FoundationWebView" ];
}

+ (void)resetForTesting {
  dispatch_source_t timerToCancel = nullptr;
  {
    std::lock_guard<std::mutex> lock(gCapabilitiesMutex);
    if (gInstalled) {
      NSSetUncaughtExceptionHandler(gPreviousExceptionHandler);
      gPreviousExceptionHandler = nullptr;
      gInstalled = false;
    }
    timerToCancel = gWatchdogTimer;
    gWatchdogTimer = nullptr;
    gWatchdogQueue = nullptr;
  }
  if (timerToCancel != nullptr) {
    dispatch_source_cancel(timerToCancel);
  }
  gHeartbeatPending.store(false, std::memory_order_relaxed);
  gStallReported.store(false, std::memory_order_relaxed);
}

@end
