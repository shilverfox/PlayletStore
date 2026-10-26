#import "FoundationConnectivity.h"
#import <Network/Network.h>
#include <atomic>
@implementation FoundationConnectivity {
  nw_path_monitor_t _monitor;
  NSString *_realm;
  NSDictionary *_state;
  NSUInteger _sequence;
  BOOL _listening;
  std::atomic_bool _closed;
}
RCT_EXPORT_MODULE(FoundationConnectivity)
+ (BOOL)requiresMainQueueSetup {
  return YES;
}
- (dispatch_queue_t)methodQueue {
  return dispatch_get_main_queue();
}
- (instancetype)init {
  if ((self = [super init])) {
    _realm = NSUUID.UUID.UUIDString;
    _state = @{
      @"schemaVersion" : @1,
      @"realmId" : _realm,
      @"sequence" : @0,
      @"connection" : @"unknown",
      @"type" : @"unknown",
      @"validated" : @"unknown",
      @"expensive" : NSNull.null,
      @"constrained" : NSNull.null
    };
    _monitor = nw_path_monitor_create();
    nw_path_monitor_set_queue(_monitor, dispatch_get_main_queue());
    __weak FoundationConnectivity *weak = self;
    nw_path_monitor_set_update_handler(_monitor, ^(nw_path_t path) {
      FoundationConnectivity *self = weak;
      if (!self || self->_closed.load())
        return;
      nw_path_status_t status = nw_path_get_status(path);
      BOOL connected = status == nw_path_status_satisfied;
      BOOL unknown = status != nw_path_status_satisfied && status != nw_path_status_unsatisfied;
      NSString *type = unknown                                                         ? @"unknown"
                       : !connected                                                    ? @"none"
                       : nw_path_uses_interface_type(path, nw_interface_type_wifi)     ? @"wifi"
                       : nw_path_uses_interface_type(path, nw_interface_type_cellular) ? @"cellular"
                       : nw_path_uses_interface_type(path, nw_interface_type_wired)    ? @"ethernet"
                                                                                       : @"other";
      self->_state = @{
        @"schemaVersion" : @1,
        @"realmId" : self->_realm,
        @"sequence" : @(++self->_sequence),
        @"connection" : unknown ? @"unknown"
        : connected             ? @"connected"
                                : @"disconnected",
        @"type" : type,
        @"validated" : @"unknown",
        @"expensive" : @(nw_path_is_expensive(path)),
        @"constrained" : @(nw_path_is_constrained(path))
      };
      if (self->_listening)
        [self sendEventWithName:@"FoundationConnectivity" body:self->_state];
    });
    nw_path_monitor_start(_monitor);
  }
  return self;
}
- (NSArray *)supportedEvents {
  return @[ @"FoundationConnectivity" ];
}
- (void)startObserving {
  if (!_closed.load())
    _listening = YES;
}
- (void)stopObserving {
  _listening = NO;
}
RCT_EXPORT_METHOD(getSnapshot : (NSDictionary *)input resolver : (RCTPromiseResolveBlock)
                      resolve rejecter : (RCTPromiseRejectBlock)reject) {
  if (_closed.load()) {
    reject(@"E_DISPOSED", @"Connectivity disposed", nil);
    return;
  }
  if (input.count != 1 || ![input[@"protocolVersion"] isKindOfClass:NSNumber.class] ||
      CFGetTypeID((__bridge CFTypeRef)input[@"protocolVersion"]) == CFBooleanGetTypeID() ||
      ![input[@"protocolVersion"] isEqual:@1]) {
    reject(@"E_UNSUPPORTED", @"Protocol unsupported", nil);
    return;
  }
  resolve(_state);
}
- (void)invalidate {
  if (_closed.exchange(true))
    return;
  nw_path_monitor_cancel(_monitor);
  if (NSThread.isMainThread) {
    _listening = NO;
    [super invalidate];
  } else
    dispatch_async(dispatch_get_main_queue(), ^{
      self->_listening = NO;
      [super invalidate];
    });
}
- (void)dealloc {
  if (_monitor)
    nw_path_monitor_cancel(_monitor);
}
@end
