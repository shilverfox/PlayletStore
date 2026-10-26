#import "FoundationNetworkHostAdapter.h"
#import "FoundationNetworkFenceGuard.h"
#import <FoundationNativeHttp/FoundationNetworkHostConfiguration.h>

@interface FoundationExistingNetworkSessionFence : NSObject<FoundationNetworkSessionFenceProvider>
@end
@implementation FoundationExistingNetworkSessionFence
- (id)withNetworkFence:(NSDictionary *)identity fence:(NSDictionary *)fence authentication:(NSString *)authentication work:(id (^)(NSString *authorization))work {
  return FoundationSessionWithNetworkFence(identity,fence,authentication,work);
}
- (id)retireNetworkIdentity:(NSDictionary *)identity work:(id (^)(void))work {
  return FoundationSessionRetireNetworkIdentity(identity,work);
}
@end

@implementation FoundationNetworkHostAdapter
+ (void)configure {
#if defined(FOUNDATION_PRODUCTION)
  FoundationNetworkTransportPolicy policy=FoundationNetworkTransportHTTPSOnly;
#else
  FoundationNetworkTransportPolicy policy=FoundationNetworkTransportInternalLoopback;
#endif
  FoundationNetworkHostConfiguration *configuration=[[FoundationNetworkHostConfiguration alloc]initWithTransportPolicy:policy sessionFenceProvider:[FoundationExistingNetworkSessionFence new]];
  if(!FoundationNetworkConfigureHost(configuration))@throw [NSException exceptionWithName:@"FoundationNetworkConfiguration" reason:@"HTTP native configuration already acquired" userInfo:nil];
}
@end
