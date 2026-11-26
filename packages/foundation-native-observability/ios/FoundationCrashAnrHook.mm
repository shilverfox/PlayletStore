#import "FoundationCrashAnrHook.h"

#include <atomic>
#include <csignal>
#include <cstring>
#include <mutex>

namespace {

struct AsyncSignalMetadata {
  std::atomic<int> signalNumber{0};
  std::atomic<int64_t> sessionEpoch{0};
  char traceparent[80]{};
};

AsyncSignalMetadata gSignalMetadata;
NSUncaughtExceptionHandler *gPreviousExceptionHandler = nullptr;
struct sigaction gPrevSigSegv {};
struct sigaction gPrevSigAbrt {};
struct sigaction gPrevSigBus {};
std::atomic<bool> gSignalHandlersInstalled{false};
__weak FoundationCrashAnrHook *gActiveHook = nil;

const char *SignalNameFromNumber(int sig) {
  switch (sig) {
    case SIGSEGV:
      return "SIGSEGV";
    case SIGABRT:
      return "SIGABRT";
    case SIGBUS:
      return "SIGBUS";
    default:
      return "SIGUNKNOWN";
  }
}

void FoundationPosixSignalHandler(int sig, siginfo_t *info, void *ucontext) {
  gSignalMetadata.signalNumber.store(sig, std::memory_order_release);

  const struct sigaction *prev = nullptr;
  if (sig == SIGSEGV) {
    prev = &gPrevSigSegv;
  } else if (sig == SIGABRT) {
    prev = &gPrevSigAbrt;
  } else if (sig == SIGBUS) {
    prev = &gPrevSigBus;
  }

  if (prev != nullptr) {
    if ((prev->sa_flags & SA_SIGINFO) != 0 && prev->sa_sigaction != nullptr) {
      prev->sa_sigaction(sig, info, ucontext);
      return;
    }
    if (prev->sa_handler != nullptr && prev->sa_handler != SIG_DFL &&
        prev->sa_handler != SIG_IGN) {
      prev->sa_handler(sig);
      return;
    }
  }

  struct sigaction defaultAction {};
  defaultAction.sa_handler = SIG_DFL;
  sigemptyset(&defaultAction.sa_mask);
  sigaction(sig, &defaultAction, nullptr);
  raise(sig);
}

void FoundationUncaughtExceptionTrampoline(NSException *exception) {
  FoundationCrashAnrHook *hook = gActiveHook;
  if (hook != nil) {
    [hook recordUncaughtException:exception];
  }
  if (gPreviousExceptionHandler != nullptr) {
    gPreviousExceptionHandler(exception);
  }
}

BOOL IsSensitiveKey(NSString *key) {
  static NSRegularExpression *regex = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    regex = [NSRegularExpression
        regularExpressionWithPattern:
            @"(authorization|cookie|token|password|secret|credential|apikey|api_key|privatekey|private_key)"
                             options:NSRegularExpressionCaseInsensitive
                               error:nil];
  });
  NSRange range = NSMakeRange(0, key.length);
  return [regex firstMatchInString:key options:0 range:range] != nil;
}

NSString *ScrubInlineSecrets(NSString *input) {
  if (input.length == 0) {
    return @"";
  }
  static NSRegularExpression *bearerRegex = nil;
  static NSRegularExpression *tokenPrefixRegex = nil;
  static dispatch_once_t onceToken;
  dispatch_once(&onceToken, ^{
    bearerRegex = [NSRegularExpression
        regularExpressionWithPattern:@"Bearer\\s+[A-Za-z0-9._~+/=-]+"
                             options:NSRegularExpressionCaseInsensitive
                               error:nil];
    tokenPrefixRegex = [NSRegularExpression
        regularExpressionWithPattern:@"\\b(?:at|rt)_[A-Za-z0-9._-]+\\b"
                             options:NSRegularExpressionCaseInsensitive
                               error:nil];
  });
  NSString *step1 =
      [bearerRegex stringByReplacingMatchesInString:input
                                            options:0
                                              range:NSMakeRange(0, input.length)
                                       withTemplate:@"Bearer [REDACTED]"];
  NSString *step2 = [tokenPrefixRegex
      stringByReplacingMatchesInString:step1
                               options:0
                                 range:NSMakeRange(0, step1.length)
                          withTemplate:@"[REDACTED]"];
  return step2;
}

NSDictionary<NSString *, id> *ScrubDictionary(NSDictionary<NSString *, id> *_Nullable input) {
  if (input == nil || input.count == 0) {
    return @{};
  }
  NSMutableDictionary<NSString *, id> *out =
      [NSMutableDictionary dictionaryWithCapacity:input.count];
  for (NSString *key in input) {
    id value = input[key];
    if (IsSensitiveKey(key)) {
      out[key] = @"[REDACTED]";
    } else if ([value isKindOfClass:[NSString class]]) {
      out[key] = ScrubInlineSecrets((NSString *)value);
    } else if ([value isKindOfClass:[NSDictionary class]]) {
      out[key] = ScrubDictionary((NSDictionary<NSString *, id> *)value);
    } else if ([value isKindOfClass:[NSNumber class]]) {
      out[key] = value;
    } else {
      out[key] = ScrubInlineSecrets([value description] ?: @"");
    }
  }
  return [out copy];
}

}  // namespace

@implementation FoundationCrashAnrHook {
  std::mutex _mutex;
  NSMutableArray<NSDictionary<NSString *, id> *> *_breadcrumbs;
  FoundationCrashAnrReportHandler _reportHandler;
  NSInteger _sessionEpoch;
  NSUInteger _maxBreadcrumbs;
  double _stallThresholdMs;
  NSString *_activeTraceparent;
  BOOL _handlersInstalled;
  BOOL _watchdogRunning;
  BOOL _stallReportedForCurrentBlock;
  dispatch_queue_t _watchdogQueue;
  dispatch_source_t _watchdogTimer;
  std::atomic<bool> _pingPending;
  std::atomic<uint64_t> _lastPingSentNs;
}

- (instancetype)init {
  return [self initWithStallThresholdMs:5000.0 maxBreadcrumbs:50 reportHandler:nil];
}

- (instancetype)initWithStallThresholdMs:(double)stallThresholdMs
                          maxBreadcrumbs:(NSUInteger)maxBreadcrumbs
                           reportHandler:(nullable FoundationCrashAnrReportHandler)reportHandler {
  self = [super init];
  if (self != nil) {
    _stallThresholdMs = stallThresholdMs > 0.0 ? stallThresholdMs : 5000.0;
    _maxBreadcrumbs = maxBreadcrumbs > 0 ? maxBreadcrumbs : 50;
    _reportHandler = [reportHandler copy];
    _breadcrumbs = [NSMutableArray arrayWithCapacity:_maxBreadcrumbs];
    _sessionEpoch = 0;
    _activeTraceparent = @"";
    _handlersInstalled = NO;
    _watchdogRunning = NO;
    _stallReportedForCurrentBlock = NO;
    _pingPending.store(false);
    _lastPingSentNs.store(0);
  }
  return self;
}

- (void)dealloc {
  [self uninstall];
}

- (NSInteger)sessionEpoch {
  std::lock_guard<std::mutex> lock(_mutex);
  return _sessionEpoch;
}

- (NSUInteger)maxBreadcrumbs {
  return _maxBreadcrumbs;
}

- (double)stallThresholdMs {
  return _stallThresholdMs;
}

- (nullable NSString *)activeTraceparent {
  std::lock_guard<std::mutex> lock(_mutex);
  return [_activeTraceparent copy];
}

- (void)setActiveTraceparent:(nullable NSString *)activeTraceparent {
  std::lock_guard<std::mutex> lock(_mutex);
  _activeTraceparent = activeTraceparent != nil ? [activeTraceparent copy] : @"";
  const char *utf8 = _activeTraceparent.UTF8String;
  if (utf8 != nullptr) {
    std::strncpy(gSignalMetadata.traceparent, utf8, sizeof(gSignalMetadata.traceparent) - 1);
    gSignalMetadata.traceparent[sizeof(gSignalMetadata.traceparent) - 1] = '\0';
  } else {
    gSignalMetadata.traceparent[0] = '\0';
  }
}

- (void)installCrashHandlers {
  std::lock_guard<std::mutex> lock(_mutex);
  if (_handlersInstalled) {
    return;
  }
  _handlersInstalled = YES;
  gActiveHook = self;
  gSignalMetadata.sessionEpoch.store(static_cast<int64_t>(_sessionEpoch),
                                     std::memory_order_release);

  gPreviousExceptionHandler = NSGetUncaughtExceptionHandler();
  NSSetUncaughtExceptionHandler(&FoundationUncaughtExceptionTrampoline);

  bool expected = false;
  if (gSignalHandlersInstalled.compare_exchange_strong(expected, true)) {
    struct sigaction action {};
    action.sa_sigaction = &FoundationPosixSignalHandler;
    action.sa_flags = SA_SIGINFO | SA_ONSTACK;
    sigemptyset(&action.sa_mask);

    sigaction(SIGSEGV, &action, &gPrevSigSegv);
    sigaction(SIGABRT, &action, &gPrevSigAbrt);
    sigaction(SIGBUS, &action, &gPrevSigBus);
  }
}

- (void)startWatchdog {
  std::lock_guard<std::mutex> lock(_mutex);
  if (_watchdogRunning) {
    return;
  }
  _watchdogRunning = YES;
  _stallReportedForCurrentBlock = NO;
  _pingPending.store(false);

  _watchdogQueue = dispatch_queue_create("org.foundation.observability.watchdog",
                                         DISPATCH_QUEUE_SERIAL);
  _watchdogTimer = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, _watchdogQueue);

  double intervalMs = _stallThresholdMs / 5.0;
  if (intervalMs < 200.0) intervalMs = 200.0;
  if (intervalMs > 1000.0) intervalMs = 1000.0;
  uint64_t intervalNs = static_cast<uint64_t>(intervalMs * 1000000.0);

  dispatch_source_set_timer(_watchdogTimer,
                            dispatch_time(DISPATCH_TIME_NOW, static_cast<int64_t>(intervalNs)),
                            intervalNs,
                            intervalNs / 4);

  __weak FoundationCrashAnrHook *weakSelf = self;
  dispatch_source_set_event_handler(_watchdogTimer, ^{
    FoundationCrashAnrHook *strongSelf = weakSelf;
    if (strongSelf == nil) {
      return;
    }
    uint64_t nowNs = clock_gettime_nsec_np(CLOCK_UPTIME_RAW);
    if (!strongSelf->_pingPending.load(std::memory_order_acquire)) {
      strongSelf->_pingPending.store(true, std::memory_order_release);
      strongSelf->_lastPingSentNs.store(nowNs, std::memory_order_release);
      dispatch_async(dispatch_get_main_queue(), ^{
        FoundationCrashAnrHook *innerSelf = weakSelf;
        if (innerSelf == nil) {
          return;
        }
        innerSelf->_pingPending.store(false, std::memory_order_release);
        std::lock_guard<std::mutex> innerLock(innerSelf->_mutex);
        innerSelf->_stallReportedForCurrentBlock = NO;
      });
    } else {
      uint64_t sentNs = strongSelf->_lastPingSentNs.load(std::memory_order_acquire);
      if (nowNs > sentNs) {
        double elapsedMs = static_cast<double>(nowNs - sentNs) / 1000000.0;
        [strongSelf evaluateMainThreadStallMs:elapsedMs];
      }
    }
  });
  dispatch_resume(_watchdogTimer);
}

- (void)uninstall {
  std::lock_guard<std::mutex> lock(_mutex);
  if (_handlersInstalled) {
    _handlersInstalled = NO;
    if (gActiveHook == self) {
      NSSetUncaughtExceptionHandler(gPreviousExceptionHandler);
      gPreviousExceptionHandler = nullptr;
      gActiveHook = nil;
    }
    bool expected = true;
    if (gSignalHandlersInstalled.compare_exchange_strong(expected, false)) {
      sigaction(SIGSEGV, &gPrevSigSegv, nullptr);
      sigaction(SIGABRT, &gPrevSigAbrt, nullptr);
      sigaction(SIGBUS, &gPrevSigBus, nullptr);
    }
  }
  if (_watchdogRunning) {
    _watchdogRunning = NO;
    if (_watchdogTimer != nil) {
      dispatch_source_cancel(_watchdogTimer);
      _watchdogTimer = nil;
    }
    _watchdogQueue = nil;
  }
}

- (void)addBreadcrumbWithCategory:(NSString *)category
                          message:(NSString *)message
                             data:(nullable NSDictionary<NSString *, id> *)data {
  std::lock_guard<std::mutex> lock(_mutex);
  NSDictionary<NSString *, id> *entry = @{
    @"category" : ScrubInlineSecrets(category ?: @"general"),
    @"message" : ScrubInlineSecrets(message ?: @""),
    @"data" : ScrubDictionary(data),
    @"sessionEpoch" : @(_sessionEpoch),
    @"timestampMs" : @((long long)([[NSDate date] timeIntervalSince1970] * 1000.0)),
  };
  while (_breadcrumbs.count >= _maxBreadcrumbs) {
    [_breadcrumbs removeObjectAtIndex:0];
  }
  [_breadcrumbs addObject:entry];
}

- (NSArray<NSDictionary<NSString *, id> *> *)breadcrumbsSnapshot {
  std::lock_guard<std::mutex> lock(_mutex);
  return [_breadcrumbs copy];
}

- (void)clearForUserSwitchEpoch:(NSInteger)epoch {
  std::lock_guard<std::mutex> lock(_mutex);
  [_breadcrumbs removeAllObjects];
  _sessionEpoch = epoch;
  _activeTraceparent = @"";
  _stallReportedForCurrentBlock = NO;
  gSignalMetadata.signalNumber.store(0, std::memory_order_release);
  gSignalMetadata.sessionEpoch.store(static_cast<int64_t>(epoch), std::memory_order_release);
  gSignalMetadata.traceparent[0] = '\0';
}

- (BOOL)evaluateMainThreadStallMs:(double)elapsedMs {
  FoundationCrashAnrReportHandler handler = nil;
  NSDictionary<NSString *, id> *report = nil;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    if (elapsedMs < _stallThresholdMs || _stallReportedForCurrentBlock) {
      return NO;
    }
    _stallReportedForCurrentBlock = YES;
    handler = _reportHandler;
    report = @{
      @"kind" : @"anr",
      @"platform" : @"ios",
      @"sessionEpoch" : @(_sessionEpoch),
      @"traceparent" : _activeTraceparent ?: @"",
      @"signal" : @"MAIN_THREAD_WATCHDOG",
      @"message" : [NSString stringWithFormat:@"Main thread stalled for %.1fms (threshold=%.1fms)",
                                              elapsedMs, _stallThresholdMs],
      @"breadcrumbs" : [_breadcrumbs copy],
      @"timestampMs" : @((long long)([[NSDate date] timeIntervalSince1970] * 1000.0)),
    };
  }
  if (handler != nil && report != nil) {
    handler(report);
  }
  return YES;
}

- (NSDictionary<NSString *, id> *)recordSignalMetadata:(int)signalNumber {
  gSignalMetadata.signalNumber.store(signalNumber, std::memory_order_release);
  FoundationCrashAnrReportHandler handler = nil;
  NSDictionary<NSString *, id> *report = nil;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    handler = _reportHandler;
    NSString *sigName = [NSString stringWithUTF8String:SignalNameFromNumber(signalNumber)];
    report = @{
      @"kind" : @"native_crash",
      @"platform" : @"ios",
      @"sessionEpoch" : @(_sessionEpoch),
      @"traceparent" : _activeTraceparent ?: @"",
      @"signal" : sigName ?: @"SIGUNKNOWN",
      @"signalNumber" : @(signalNumber),
      @"message" : [NSString stringWithFormat:@"POSIX signal %@ (%d)", sigName, signalNumber],
      @"breadcrumbs" : [_breadcrumbs copy],
      @"timestampMs" : @((long long)([[NSDate date] timeIntervalSince1970] * 1000.0)),
    };
  }
  if (handler != nil && report != nil) {
    handler(report);
  }
  return report;
}

- (NSDictionary<NSString *, id> *)recordUncaughtException:(NSException *)exception {
  FoundationCrashAnrReportHandler handler = nil;
  NSDictionary<NSString *, id> *report = nil;
  {
    std::lock_guard<std::mutex> lock(_mutex);
    handler = _reportHandler;
    NSString *reason = ScrubInlineSecrets(exception.reason ?: @"Uncaught NSException");
    NSString *stack = ScrubInlineSecrets(
        [exception.callStackSymbols componentsJoinedByString:@"\n"] ?: @"");
    report = @{
      @"kind" : @"native_crash",
      @"platform" : @"ios",
      @"sessionEpoch" : @(_sessionEpoch),
      @"traceparent" : _activeTraceparent ?: @"",
      @"signal" : exception.name ?: @"NSException",
      @"message" : reason,
      @"stack" : stack,
      @"breadcrumbs" : [_breadcrumbs copy],
      @"timestampMs" : @((long long)([[NSDate date] timeIntervalSince1970] * 1000.0)),
    };
  }
  if (handler != nil && report != nil) {
    handler(report);
  }
  return report;
}

+ (int)lastRecordedSignalNumber {
  return gSignalMetadata.signalNumber.load(std::memory_order_acquire);
}

@end
