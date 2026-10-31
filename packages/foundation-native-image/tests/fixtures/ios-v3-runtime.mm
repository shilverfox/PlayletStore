#import <UIKit/UIKit.h>
#import "FoundationImageLifecycleOwnerV3.h"
#import "FoundationImageHostConfiguration.h"
#import <FoundationNativeStorage/FoundationResourceJsonV3.h>
#import <CommonCrypto/CommonDigest.h>

// Compiled fixture authority only. Production authorization is NativeSession's
// real Boot/reducer/WAL; this probe verifies Image's actual OS resources against
// the native authority port, never substitutes this port in a consumer App.
@interface ProbeAuthority:NSObject<FoundationResourceSessionAuthorityV3,FoundationResourceSessionPublicationV3>
@property(nonatomic,strong) FoundationResourceIdentityV3 *current;
@property(nonatomic,strong) FoundationResourceFenceV3 *fence;
@property(nonatomic,strong) NSMutableDictionary *enrollments;
@property(nonatomic,strong) NSArray *pins;
@property int64_t closed;
@property NSUInteger confirmations;
@end
@implementation ProbeAuthority
- (id)run:(FoundationResourceAuthorizationKindV3)kind identity:(FoundationResourceIdentityV3*)identity fence:(FoundationResourceFenceV3*)fence ticket:(NSString*)ticket work:(FoundationResourceWorkV3)work {
  NSCAssert([fence isEqual:_fence],@"stale fence");
  NSCAssert(kind==FoundationResourceAuthorizationCleanupV3 ? identity.generation<=_closed:[identity isEqual:_current],@"not current");
  return [FoundationResourceSessionScopeV3 runAuthorizedWithKind:kind identity:identity fence:fence ticket:ticket producerClosedThrough:_closed enrollments:_enrollments moduleAuthorizer:^(NSString *module){NSCAssert([module isEqual:@"probe"],@"unauthorized module");} leaseMinter:^NSString*(FoundationStorageLeaseBindingV3*){abort();} publication:self retainedPins:_pins work:work];
}
- (id)withObservationFence:(FoundationResourceFenceV3*)f work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationObservationV3 identity:_current fence:f ticket:nil work:w];}
- (id)withEnrollmentIdentity:(FoundationResourceIdentityV3*)i fence:(FoundationResourceFenceV3*)f work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationEnrollmentV3 identity:i fence:f ticket:nil work:w];}
- (id)withCurrentIdentity:(FoundationResourceIdentityV3*)i fence:(FoundationResourceFenceV3*)f work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationCurrentV3 identity:i fence:f ticket:nil work:w];}
- (id)withCandidateIdentity:(FoundationResourceIdentityV3*)i currentFence:(FoundationResourceFenceV3*)f transitionTicket:(NSString*)t work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationCandidateV3 identity:i fence:f ticket:t work:w];}
- (id)withCleanupIdentity:(FoundationResourceIdentityV3*)i currentFence:(FoundationResourceFenceV3*)f cleanupTicket:(NSString*)t work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationCleanupV3 identity:i fence:f ticket:t work:w];}
- (void)recordEnrollmentForDomain:(NSString*)domain durableHeadJSON:(NSString*)json {
  NSDictionary *head=FoundationResourceParseJsonV3([json dataUsingEncoding:NSUTF8StringEncoding],1048576),*slot=head[@"environments"][_current.environment];
  _enrollments[domain]=[[FoundationResourceEnrollmentV3 alloc]initWithCoverageId:slot[@"coverageId"] environment:_current.environment startGeneration:FoundationResourceUIntV3(slot[@"startGeneration"],0)];
}
- (void)recordAdmissionForDomain:(NSString*)domain durableHeadJSON:(NSString*)head {}
- (void)recordCleanupConfirmationForDomain:(NSString*)domain durableHeadJSON:(NSString*)head basis:(NSString*)basis {_confirmations++;NSCAssert([basis isEqual:@"physical"]||[basis isEqual:@"retired-range"]||[basis isEqual:@"covered-empty"],@"basis");}
- (NSString*)readEmbeddedDomainHeadForDomain:(NSString*)domain {abort();}
- (NSString*)applyEmbeddedDomainCommandForDomain:(NSString*)domain commandJSON:(NSString*)command {abort();}
- (FoundationResourceNativeConfirmationV3*)cachedCleanupConfirmationForDomain:(NSString*)domain{return nil;}
@end
@interface ProbeProvider:NSObject<FoundationImageVerifiedInstallationProvider>@end
@implementation ProbeProvider
- (NSData*)readExistingInstallationSecret {unsigned char data[32];for(int i=0;i<32;i++)data[i]=(unsigned char)i;return [NSData dataWithBytes:data length:32];}
@end
id FoundationImageWithLegacySnapshotV3(id(^work)(NSDictionary*)) {
  // No v2 producer is linked into this isolated probe. Do not fabricate a
  // migration snapshot if somebody installs legacy state in its container.
  NSString *old=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"foundation-image-identities-v2"];
  NSCAssert(![NSFileManager.defaultManager fileExistsAtPath:old],@"unexpected v2 source");return work(nil);
}
static NSString *ProbeArgument(NSString *name) {
  NSArray *args=NSProcessInfo.processInfo.arguments;NSUInteger at=[args indexOfObject:name];
  return at!=NSNotFound&&at+1<args.count?args[at+1]:nil;
}
static void WriteReport(NSDictionary *report) {
  NSMutableDictionary *tagged=[report mutableCopy];tagged[@"runId"]=ProbeArgument(@"--probe-run-id")?:@"manual";report=tagged;
  NSString *path=[NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"image-v3-result.json"];
  [[NSJSONSerialization dataWithJSONObject:report options:NSJSONWritingPrettyPrinted error:nil]writeToFile:path atomically:YES];NSLog(@"IMAGE_V3_PROBE %@",report);
}
@interface ProbeApp:NSObject<UIApplicationDelegate>
@property(nonatomic,strong) UIWindow *window;
@property(nonatomic,strong) ProbeAuthority *authority;
@property(nonatomic,strong) UIImageView *view;
@property BOOL lateRejected,lateResolved;
@end
@implementation ProbeApp
- (BOOL)application:(UIApplication*)application didFinishLaunchingWithOptions:(NSDictionary*)options {
  _window=[[UIWindow alloc]initWithFrame:UIScreen.mainScreen.bounds];UIViewController *controller=[UIViewController new];controller.view.backgroundColor=UIColor.whiteColor;_view=[[UIImageView alloc]initWithFrame:CGRectMake(20,100,180,180)];[controller.view addSubview:_view];_window.rootViewController=controller;[_window makeKeyAndVisible];
  dispatch_async(dispatch_get_main_queue(),^{[self start];});return YES;
}
- (void)start {
  @try {
    ProbeProvider *provider=[ProbeProvider new];NSData *secret=[provider readExistingInstallationSecret];unsigned char hash[32];CC_SHA256(secret.bytes,(CC_LONG)secret.length,hash);NSMutableString *installation=[NSMutableString new];for(int i=0;i<32;i++)[installation appendFormat:@"%02x",hash[i]];
    ProbeAuthority *a=[ProbeAuthority new];_authority=a;a.closed=0;a.enrollments=[NSMutableDictionary new];NSString *app=NSBundle.mainBundle.bundleIdentifier;
    a.current=[[FoundationResourceIdentityV3 alloc]initWithInstallation:installation appId:app environment:@"production" accountId:@"probe-account" generation:1];a.fence=[[FoundationResourceFenceV3 alloc]initWithInstallation:installation bootId:@"probe-boot" realmId:@"probe-realm" environment:@"production" generation:1 revision:1];a.pins=@[a.current];
    NSCAssert(FoundationImageConfigureHost([[FoundationImageHostConfiguration alloc]initWithTransportPolicy:FoundationImageTransportInternalLoopback installationProvider:provider sessionAuthorityV3:a]),@"configure");
    FoundationImageLifecycleOwnerV3 *owner=FoundationImageLifecycleOwnerV3.shared;NSString *existing=[owner inspectHeadForInstallation:installation];
    if(existing){NSDictionary *head=FoundationResourceParseJsonV3([existing dataUsingEncoding:NSUTF8StringEncoding],1048576);int64_t retired=FoundationResourceUIntV3(head[@"environments"][@"production"][@"retiredThrough"],-1);uint64_t generation=MAX(1,retired+1);a.current=[[FoundationResourceIdentityV3 alloc]initWithInstallation:installation appId:app environment:@"production" accountId:@"probe-account" generation:generation];a.fence=[[FoundationResourceFenceV3 alloc]initWithInstallation:installation bootId:@"probe-boot" realmId:@"probe-realm" environment:@"production" generation:generation revision:1];a.closed=generation-1;a.pins=@[a.current];}
    [owner enrollCurrentIdentity:a.current fence:a.fence];
    for(NSString *domain in @[@"debug",@"storage",@"network"])a.enrollments[domain]=[[FoundationResourceEnrollmentV3 alloc]initWithCoverageId:domain environment:@"production" startGeneration:1];
    NSDictionary *identity=FoundationResourceIdentityJsonV3(a.current);NSDictionary *fence=@{@"installation":installation,@"bootId":@"probe-boot",@"realmId":@"probe-realm",@"environment":@"production",@"generation":@(a.current.generation),@"revision":@1};
    NSDictionary *input=@{@"protocolVersion":@3,@"current":@{@"protocolVersion":@3,@"identity":identity,@"fence":fence},@"moduleId":@"probe",@"sessionId":@"runtime",@"requestId":NSUUID.UUID.UUIDString,@"source":@{@"kind":@"remote",@"uri":ProbeArgument(@"--fixture-url")?:@"http://127.0.0.1:19463/image.png",@"authorizationIdentity":@"probe-auth"},@"privacy":@"private",@"width":@16,@"height":@16};
    [owner operation:@"load" input:input resolve:^(id result){dispatch_async(dispatch_get_main_queue(),^{[self loaded:result identity:identity fence:fence];});} reject:^(NSString *code,NSString *message,NSError *error){WriteReport(@{@"passed":@NO,@"stage":@"load",@"code":code});}];
  }@catch(NSException *error){WriteReport(@{@"passed":@NO,@"stage":@"start",@"error":error.name,@"reason":error.reason?:@"",@"stack":error.callStackSymbols});}
}
- (void)loaded:(NSDictionary*)result identity:(NSDictionary*)identity fence:(NSDictionary*)fence {
  @try {
    FoundationImageLifecycleOwnerV3 *owner=FoundationImageLifecycleOwnerV3.shared;ProbeAuthority *a=_authority;FoundationResourceIdentityV3 *previous=a.current;
    NSMutableDictionary *binding=[identity mutableCopy];binding[@"token"]=result[@"token"];binding[@"moduleId"]=@"probe";binding[@"sessionId"]=@"runtime";binding[@"accountGeneration"]=identity[@"generation"];[binding removeObjectsForKeys:@[@"installation",@"generation"]];[owner renderView:_view binding:binding];NSCAssert(_view.image!=nil&&_view.image.size.width>0,@"actual UIImageView image");
    NSString *headJSON=[owner inspectHeadForInstallation:previous.installation];NSDictionary *head=FoundationResourceParseJsonV3([headJSON dataUsingEncoding:NSUTF8StringEncoding],1048576);NSDictionary *row=[head[@"live"]firstObject];NSString *name=row[@"payload"][@"namespace"];
    NSString *root=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"foundation-image-head-v3"],*directory=[[root stringByAppendingPathComponent:@"resources"]stringByAppendingPathComponent:name];NSArray *files=[NSFileManager.defaultManager contentsOfDirectoryAtPath:directory error:nil];NSCAssert(files.count==1&&[files[0]hasPrefix:@"private-"]&&[row[@"payload"][@"temporaryFiles"]count]==0,@"real cache and settled temp");
    NSData *sealed=[NSData dataWithContentsOfFile:[root stringByAppendingPathComponent:@"head.json"]];NSCAssert(sealed.length>28&&[[NSString alloc]initWithData:sealed encoding:NSUTF8StringEncoding]==nil,@"sealed metadata");
    NSString *slowURL=[(ProbeArgument(@"--fixture-url")?:@"http://127.0.0.1:19463/image.png") stringByReplacingOccurrencesOfString:@"image.png" withString:@"slow.png"];
    NSDictionary *slow=@{@"protocolVersion":@3,@"current":@{@"protocolVersion":@3,@"identity":identity,@"fence":fence},@"moduleId":@"probe",@"sessionId":@"runtime",@"requestId":NSUUID.UUID.UUIDString,@"source":@{@"kind":@"remote",@"uri":slowURL,@"authorizationIdentity":@"probe-auth"},@"privacy":@"private",@"cachePolicy":@"refresh",@"width":@16,@"height":@16};
    [owner operation:@"load" input:slow resolve:^(id value){self.lateResolved=YES;} reject:^(NSString *code,NSString*,NSError*){self.lateRejected=[code isEqual:@"E_IMAGE_CANCELLED"];}];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,200*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
      @try {
        a.current=[[FoundationResourceIdentityV3 alloc]initWithInstallation:previous.installation appId:previous.appId environment:previous.environment accountId:@"new-account" generation:previous.generation+1];a.fence=[[FoundationResourceFenceV3 alloc]initWithInstallation:previous.installation bootId:@"probe-boot" realmId:@"probe-realm" environment:@"production" generation:a.current.generation revision:2];a.closed=previous.generation;a.pins=@[a.current,previous];
        [owner closeAndConfirmIdentity:previous currentFence:a.fence cleanupTicket:@"cleanup-ticket"];NSCAssert(a.confirmations==0,@"main-thread barrier cannot be fabricated");
        dispatch_async(dispatch_get_main_queue(),^{[self finalizePrevious:previous directory:directory deadline:NSProcessInfo.processInfo.systemUptime+5];});
      }@catch(NSException *error){WriteReport(@{@"passed":@NO,@"stage":@"begin",@"error":error.name,@"reason":error.reason?:@""});}
    });
  }@catch(NSException *error){WriteReport(@{@"passed":@NO,@"stage":@"loaded",@"error":error.name,@"reason":error.reason?:@"",@"stack":error.callStackSymbols});}
}
- (void)finalizePrevious:(FoundationResourceIdentityV3*)previous directory:(NSString*)directory deadline:(NSTimeInterval)deadline {
  @try {
    FoundationImageLifecycleOwnerV3 *owner=FoundationImageLifecycleOwnerV3.shared;ProbeAuthority *a=_authority;
    [owner closeAndConfirmIdentity:previous currentFence:a.fence cleanupTicket:@"cleanup-ticket"];
    if(a.confirmations==0){NSCAssert(NSProcessInfo.processInfo.systemUptime<deadline,@"real network work did not settle");dispatch_after(dispatch_time(DISPATCH_TIME_NOW,20*NSEC_PER_MSEC),dispatch_get_main_queue(),^{[self finalizePrevious:previous directory:directory deadline:deadline];});return;}
    NSCAssert(a.confirmations==1&&self.view.image==nil,@"physical confirmation/view clear");NSCAssert(![NSFileManager.defaultManager fileExistsAtPath:directory],@"namespace deleted");
    NSDictionary *fence=@{@"installation":previous.installation,@"bootId":@"probe-boot",@"realmId":@"probe-realm",@"environment":@"production",@"generation":@(a.current.generation),@"revision":@2};
    [owner operation:@"compact" input:@{@"protocolVersion":@3,@"domain":@"image",@"fence":fence} resolve:^(id value){NSCAssert([value[@"status"]isEqual:@"deferred"],@"retained pin blocks compaction");} reject:^(NSString*,NSString*,NSError*){abort();}];
    a.pins=@[a.current];[owner operation:@"compact" input:@{@"protocolVersion":@3,@"domain":@"image",@"fence":fence} resolve:^(id value){NSCAssert([value[@"retiredThrough"]unsignedLongLongValue]==previous.generation&&[value[@"liveRecords"]intValue]==0,@"range retired atomically");} reject:^(NSString*,NSString*,NSError*){abort();}];
    dispatch_after(dispatch_time(DISPATCH_TIME_NOW,1200*NSEC_PER_MSEC),dispatch_get_main_queue(),^{
      BOOL valid=self.lateRejected&&!self.lateResolved&&self.view.image==nil;
      WriteReport(@{@"passed":@(valid),@"generation":@(previous.generation),@"nativeDecode":@YES,@"nativeView":@YES,@"encryptedHeadWAL":@YES,@"boundedDiskCache":@YES,@"physicalCleanup":@YES,@"retainedPins":@YES,@"lateCancellation":@(valid),@"fullSessionIntegration":@NO});
    });
  }@catch(NSException *error){WriteReport(@{@"passed":@NO,@"stage":@"cleanup",@"error":error.name,@"reason":error.reason?:@"",@"stack":error.callStackSymbols});}
}

@end
int main(int argc,char **argv){@autoreleasepool{return UIApplicationMain(argc,argv,nil,NSStringFromClass(ProbeApp.class));}}
