#import "FoundationSessionDebugTaskV3Internal.h"
#import "FoundationDebugIdentityRegistry.h"
#include <atomic>
@implementation FoundationSessionDebugTaskV3 {
  std::atomic<int> _state;
  void (^_authorize)(dispatch_block_t);
  dispatch_block_t _cancelAndDrain;
  void (^_released)(FoundationSessionDebugTaskV3 *);
}
- (instancetype)initWithIdentity:(FoundationResourceIdentityV3 *)identity
                           fence:(FoundationResourceFenceV3 *)fence
                        moduleId:(NSString *)moduleId
                       sessionId:(NSString *)sessionId
                       authorize:(void (^)(dispatch_block_t))authorize
                  cancelAndDrain:(dispatch_block_t)cancelAndDrain
                        released:(void (^)(FoundationSessionDebugTaskV3 *))released {
  if ((self = [super init])) {
    _identity = identity;
    _fence = fence;
    _moduleId = [moduleId copy];
    _sessionId = [sessionId copy];
    _authorize = [authorize copy];
    _cancelAndDrain = [cancelAndDrain copy];
    _released = [released copy];
    _state.store(0);
  }
  return self;
}
- (void)start:(dispatch_block_t)enqueue {
  _authorize(^{
    int expected = 0;
    FDCheck(self->_state.compare_exchange_strong(expected, 1), @"E_DEBUG_TASK_CONSUMED");
    enqueue();
  });
}
- (void)publish:(dispatch_block_t)deliver {
  _authorize(^{
    int expected = 1;
    FDCheck(self->_state.compare_exchange_strong(expected, 2), @"E_DEBUG_TASK_RETIRED");
    self->_released(self);
    deliver();
  });
}
- (void)cancel {
  int old = _state.load();
  while (true) {
    if (old == 2 || old == 4)
      return;
    if (old == 3 || _state.compare_exchange_weak(old, 3))
      break;
  }
  _cancelAndDrain();
  _state.store(4);
  _released(self);
}
@end
