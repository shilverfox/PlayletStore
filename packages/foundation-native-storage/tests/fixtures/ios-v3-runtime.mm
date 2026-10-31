#import <UIKit/UIKit.h>
#import "FoundationStorageLifecycleOwnerV3.h"
#import "FoundationStorageLegacyBarrierV3.h"
#import "FoundationResourceJsonV3.h"
#import <CommonCrypto/CommonDigest.h>

// This authority is a compiled fixture, never installed into a consumer App.
// Keychain, AES-GCM, FMC WAL, flock, CAS, receipt GC and physical cleanup are real.
@interface StorageProbeAuthority:NSObject<FoundationResourceSessionAuthorityV3,FoundationResourceSessionPublicationV3>
@property FoundationResourceIdentityV3 *current;
@property FoundationResourceFenceV3 *fence;
@property NSMutableDictionary *enrollments;
@property NSArray *pins;
@property int64_t closed;
@property NSUInteger confirmations;
@end
@implementation StorageProbeAuthority
- (id)run:(FoundationResourceAuthorizationKindV3)kind identity:(FoundationResourceIdentityV3 *)identity fence:(FoundationResourceFenceV3 *)fence ticket:(NSString *)ticket work:(FoundationResourceWorkV3)work {
  NSCAssert([fence isEqual:_fence],@"probe stale fence");
  NSCAssert(kind==FoundationResourceAuthorizationCleanupV3 ? (int64_t)identity.generation<=_closed : [identity isEqual:_current],@"probe current");
  return [FoundationResourceSessionScopeV3 runAuthorizedWithKind:kind identity:identity fence:fence ticket:ticket producerClosedThrough:_closed enrollments:_enrollments
    moduleAuthorizer:^(NSString *module){NSCAssert([module isEqual:@"probe"],@"probe module");}
    leaseMinter:^NSString *(FoundationStorageLeaseBindingV3 *){return [@"" stringByPaddingToLength:64 withString:@"a" startingAtIndex:0];}
    publication:self retainedPins:_pins work:work];
}
- (id)withObservationFence:(FoundationResourceFenceV3 *)f work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationObservationV3 identity:_current fence:f ticket:nil work:w];}
- (id)withEnrollmentIdentity:(FoundationResourceIdentityV3 *)i fence:(FoundationResourceFenceV3 *)f work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationEnrollmentV3 identity:i fence:f ticket:nil work:w];}
- (id)withCurrentIdentity:(FoundationResourceIdentityV3 *)i fence:(FoundationResourceFenceV3 *)f work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationCurrentV3 identity:i fence:f ticket:nil work:w];}
- (id)withCandidateIdentity:(FoundationResourceIdentityV3 *)i currentFence:(FoundationResourceFenceV3 *)f transitionTicket:(NSString *)t work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationCandidateV3 identity:i fence:f ticket:t work:w];}
- (id)withCleanupIdentity:(FoundationResourceIdentityV3 *)i currentFence:(FoundationResourceFenceV3 *)f cleanupTicket:(NSString *)t work:(FoundationResourceWorkV3)w{return [self run:FoundationResourceAuthorizationCleanupV3 identity:i fence:f ticket:t work:w];}
- (void)recordEnrollmentForDomain:(NSString *)domain durableHeadJSON:(NSString *)json {
  NSCAssert([domain isEqual:@"storage"],@"probe domain");NSDictionary *head=FoundationResourceParseJsonV3([json dataUsingEncoding:NSUTF8StringEncoding],1048576),*slot=head[@"environments"][_current.environment];
  _enrollments[domain]=[[FoundationResourceEnrollmentV3 alloc] initWithCoverageId:slot[@"coverageId"] environment:_current.environment startGeneration:FoundationResourceUIntV3(slot[@"startGeneration"],0)];
}
- (void)recordAdmissionForDomain:(NSString *)domain durableHeadJSON:(NSString *)head {NSCAssert([domain isEqual:@"storage"],@"probe domain");}
- (void)recordCleanupConfirmationForDomain:(NSString *)domain durableHeadJSON:(NSString *)head basis:(NSString *)basis {
  NSCAssert([domain isEqual:@"storage"] && [basis isEqual:@"physical"],@"probe physical confirmation");_confirmations++;
}
- (FoundationResourceNativeConfirmationV3 *)cachedCleanupConfirmationForDomain:(NSString *)domain{return nil;}
- (NSString *)readEmbeddedDomainHeadForDomain:(NSString *)domain{abort();}
- (NSString *)applyEmbeddedDomainCommandForDomain:(NSString *)domain commandJSON:(NSString *)command{abort();}
@end
static NSString *Argument(NSString *name) {NSArray *args=NSProcessInfo.processInfo.arguments;NSUInteger at=[args indexOfObject:name];return at!=NSNotFound && at+1<args.count ? args[at+1] : nil;}
static void Report(NSDictionary *input) {
  NSMutableDictionary *value=[input mutableCopy];value[@"runId"]=Argument(@"--probe-run-id") ?: @"manual";
  NSString *file=[NSSearchPathForDirectoriesInDomains(NSDocumentDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"storage-v3-result.json"];
  [[NSJSONSerialization dataWithJSONObject:value options:NSJSONWritingPrettyPrinted error:nil] writeToFile:file atomically:YES];NSLog(@"STORAGE_V3_PROBE %@",value);
}
static NSString *Hash(NSData *data){uint8_t bytes[32];CC_SHA256(data.bytes,(CC_LONG)data.length,bytes);NSMutableString *out=[NSMutableString new];for(int i=0;i<32;i++)[out appendFormat:@"%02x",bytes[i]];return out;}
static BOOL Rejected(dispatch_block_t work,NSString *expected) { @try{work();return NO;}@catch(NSException *e){return [e.reason isEqual:expected];} }
@interface StorageProbeApp:NSObject<UIApplicationDelegate>
@property UIWindow *window;
@end
@implementation StorageProbeApp
- (BOOL)application:(UIApplication *)application didFinishLaunchingWithOptions:(NSDictionary *)options {
  _window=[[UIWindow alloc] initWithFrame:UIScreen.mainScreen.bounds];UIViewController *view=[UIViewController new];view.view.backgroundColor=UIColor.whiteColor;_window.rootViewController=view;[_window makeKeyAndVisible];
  dispatch_async(dispatch_get_global_queue(QOS_CLASS_UTILITY,0),^{[self probe];});return YES;
}
- (void)probe {
  @try {
    NSString *installation=@"storage-probe-installation",*app=NSBundle.mainBundle.bundleIdentifier;
    StorageProbeAuthority *a=[StorageProbeAuthority new];a.enrollments=[NSMutableDictionary new];a.closed=0;
    FoundationStorageLifecycleOwnerV3 *owner=[[FoundationStorageLifecycleOwnerV3 alloc] initWithAuthority:a];
    uint64_t generation=1;NSString *existing=[owner inspectHeadForInstallation:installation];
    if(existing) {
      NSDictionary *head=FoundationResourceParseJsonV3([existing dataUsingEncoding:NSUTF8StringEncoding],1048576);
      int64_t retired=FoundationResourceUIntV3(head[@"environments"][@"production"][@"retiredThrough"],-1);
      generation=MAX(1,retired+1);
      for(NSString *kind in @[@"live",@"legacy"])for(NSDictionary *row in head[kind])generation=MAX(generation,[row[@"identity"][@"generation"] unsignedLongLongValue]+1);
    }
    BOOL legacyCase=[Argument(@"--legacy") isEqual:@"1"],legacyPerformed=NO;
    if(legacyCase && !existing) {
      NSString *base=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"foundation/pointers"];
      for(NSString *name in @[@"storage",@"storage-accounts"])[NSFileManager.defaultManager createDirectoryAtPath:[base stringByAppendingPathComponent:name] withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700} error:nil];
      NSDictionary *account=@{@"appId":app,@"environment":@"production",@"accountId":@"probe-account"};
      NSDictionary *scope=@{@"appId":app,@"environment":@"production",@"accountId":@"probe-account",@"moduleId":@"probe"};
      NSDictionary *oldIdentity=@{@"installation":installation,@"environment":@"production",@"accountId":@"probe-account",@"generation":@1};
      NSString *scopeHash=Hash(FoundationResourceJsonBytesV3(scope,1048576)),*targetHash=Hash(FoundationResourceJsonBytesV3(oldIdentity,1048576));
      NSDictionary *body=@{@"schemaVersion":@1,@"data":@{@"oldCounter":@42}};
      NSDictionary *envelope=@{@"formatVersion":@1,@"scope":scope,@"epoch":@"legacy-epoch",@"revision":@1,@"current":@{@"schemaVersion":@1,@"data":body[@"data"],@"digest":Hash(FoundationResourceJsonBytesV3(body,1048576))},@"backup":NSNull.null};
      NSDictionary *state=@{@"formatVersion":@2,@"account":account,@"epoch":@"legacy-epoch",@"scopes":@{scopeHash:scope},@"pendingCleanup":NSNull.null,@"cleanupReceipts":@{},@"identityTargets":@{targetHash:@{@"identity":oldIdentity,@"transactionId":targetHash,@"expectedEpoch":@"legacy-epoch"}}};
      NSArray *paths=@[[base stringByAppendingPathComponent:[NSString stringWithFormat:@"storage/%@.json",scopeHash]],[base stringByAppendingPathComponent:[NSString stringWithFormat:@"storage-accounts/%@.json",Hash(FoundationResourceJsonBytesV3(account,1048576))]]];
      NSArray *values=@[envelope,state];
      for(NSUInteger i=0;i<paths.count;i++) {NSCAssert(![NSFileManager.defaultManager fileExistsAtPath:paths[i]],@"no fixture overwrite");[FoundationResourceJsonBytesV3(values[i],1048576) writeToFile:paths[i] options:NSDataWritingWithoutOverwriting error:nil];[NSFileManager.defaultManager setAttributes:@{NSFilePosixPermissions:@0600} ofItemAtPath:paths[i] error:nil];}
    }
    a.current=[[FoundationResourceIdentityV3 alloc] initWithInstallation:installation appId:app environment:@"production" accountId:@"probe-account" generation:generation];
    a.fence=[[FoundationResourceFenceV3 alloc] initWithInstallation:installation bootId:@"probe-boot" realmId:@"probe-realm" environment:@"production" generation:generation revision:1];a.closed=(int64_t)generation-1;a.pins=@[a.current];
    [owner enrollCurrentIdentity:a.current fence:a.fence];
    for(NSString *domain in @[@"debug",@"image",@"network"])a.enrollments[domain]=[[FoundationResourceEnrollmentV3 alloc] initWithCoverageId:domain environment:@"production" startGeneration:generation];
    if(legacyCase) {
      NSDictionary *before=FoundationResourceParseJsonV3([[owner inspectHeadForInstallation:installation] dataUsingEncoding:NSUTF8StringEncoding],1048576);
      NSArray *legacy=before[@"legacy"];
      if(legacy.count) {
        NSCAssert(legacy.count==1,@"one exact legacy target");FoundationResourceIdentityV3 *old=FoundationResourceIdentityFromJsonV3(legacy[0][@"identity"]);
        if([old isEqual:a.current])NSCAssert(Rejected(^{[owner openStorageLeaseForIdentity:old fence:a.fence moduleId:@"probe"];},@"E_STORAGE_LEGACY_CLEANUP_REQUIRED"),@"legacy is never producer");
        NSString *root=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"foundation"];
        NSString *oldRelative=[legacy[0][@"payload"][@"scopes"] firstObject][@"path"],*oldPath=[root stringByAppendingPathComponent:oldRelative];
        NSData *oldBytes=[NSData dataWithContentsOfFile:oldPath];NSCAssert(oldBytes.length>0,@"actual legacy resource");
        generation=MAX(generation,old.generation+1);a.current=[[FoundationResourceIdentityV3 alloc] initWithInstallation:installation appId:app environment:@"production" accountId:@"probe-account" generation:generation];a.closed=generation-1;
        a.fence=[[FoundationResourceFenceV3 alloc] initWithInstallation:installation bootId:@"probe-boot" realmId:@"probe-realm" environment:@"production" generation:generation revision:2];a.pins=@[old,a.current];
        NSCAssert([[owner beginCleanupForIdentity:old fence:a.fence ticket:@"legacy-cleanup"][@"status"] isEqual:@"pending"],@"retiring actual legacy");
        [@"{\"tampered\":true}" writeToFile:oldPath atomically:NO encoding:NSUTF8StringEncoding error:nil];
        NSCAssert(Rejected(^{[owner completeCleanupForIdentity:old fence:a.fence ticket:@"legacy-cleanup"];},@"E_STORAGE_LEGACY_SOURCE_CHANGED") && [NSFileManager.defaultManager fileExistsAtPath:oldPath],@"sealed SHA refusal preserves changed source");
        [oldBytes writeToFile:oldPath atomically:NO];
        NSCAssert([[owner completeCleanupForIdentity:old fence:a.fence ticket:@"legacy-cleanup"][@"status"] isEqual:@"completed"] && ![NSFileManager.defaultManager fileExistsAtPath:oldPath],@"legacy actual delete before proof");
        a.pins=@[a.current];[owner compactWithFence:a.fence];a.confirmations=0;
        NSDictionary *after=FoundationResourceParseJsonV3([[owner inspectHeadForInstallation:installation] dataUsingEncoding:NSUTF8StringEncoding],1048576);
        NSCAssert([after[@"legacy"] count]==0,@"head then manifest old target GC");legacyPerformed=YES;
      }
      NSCAssert(legacyPerformed,@"this run must exercise actual legacy cutover");
    }
    NSDictionary *lease=[owner openStorageLeaseForIdentity:a.current fence:a.fence moduleId:@"probe"];
    NSString *leaseId=lease[@"leaseId"];
    NSCAssert([[owner readStorageForIdentity:a.current fence:a.fence leaseId:leaseId][@"revision"] isEqual:@0],@"empty scope");
    NSDictionary *first=[owner writeStorageForIdentity:a.current fence:a.fence leaseId:leaseId operationId:@"write-0" expectedRevision:0 data:@"{\"counter\":0}"];
    NSCAssert([first[@"revision"] isEqual:@1],@"actual commit");
    NSCAssert([[owner writeStorageForIdentity:a.current fence:a.fence leaseId:leaseId operationId:@"write-0" expectedRevision:0 data:@"{\"counter\":0}"] isEqual:first],@"retained exact replay");
    NSCAssert(Rejected(^{[owner writeStorageForIdentity:a.current fence:a.fence leaseId:leaseId operationId:@"write-0" expectedRevision:0 data:@"{\"counter\":999}"];},@"E_STORAGE_OPERATION_CONFLICT"),@"wrong same UUID");
    NSCAssert(Rejected(^{[owner writeStorageForIdentity:a.current fence:a.fence leaseId:leaseId operationId:@"stale-cas" expectedRevision:0 data:@"{}"];},@"E_STORAGE_CAS_CONFLICT"),@"CAS protects actual data");
    for(uint64_t i=1;i<140;i++) {
      NSDictionary *result=[owner writeStorageForIdentity:a.current fence:a.fence leaseId:leaseId operationId:[NSString stringWithFormat:@"write-%llu",i] expectedRevision:i data:[NSString stringWithFormat:@"{\"counter\":%llu}",i]];
      NSCAssert([result[@"revision"] unsignedLongLongValue]==i+1,@"real CAS loop");
    }
    NSCAssert([[owner inspectStorageWriteForIdentity:a.current fence:a.fence leaseId:leaseId operationId:@"write-0"][@"status"] isEqual:@"unknown"],@"GC UUID unknown");
    NSCAssert([[owner readStorageForIdentity:a.current fence:a.fence leaseId:leaseId][@"revision"] unsignedLongLongValue]==140,@"latest revision");
    NSCAssert(Rejected(^{[owner readStorageForIdentity:a.current fence:a.fence leaseId:[leaseId stringByAppendingString:@"0"]];},@"E_STORAGE_LEASE"),@"bad lease");
    NSCAssert(Rejected(^{FoundationStorageWithLegacyTransactionV3(^{FoundationStorageLegacyCheckAccessV3(@"pointers/storage/old");});},@"E_STORAGE_V3_REQUIRED"),@"real generic barrier");
    NSString *json=[owner inspectHeadForInstallation:installation];NSDictionary *head=FoundationResourceParseJsonV3([json dataUsingEncoding:NSUTF8StringEncoding],1048576);
    NSDictionary *row=[head[@"live"] lastObject];NSCAssert([row[@"payload"][@"writes"] count]==0,@"head pin settled");
    NSString *root=[NSSearchPathForDirectoriesInDomains(NSApplicationSupportDirectory,NSUserDomainMask,YES).firstObject stringByAppendingPathComponent:@"foundation-storage-v3"];
    NSString *relative=[row[@"payload"][@"scopes"] firstObject][@"path"];
    NSData *scopeCipher=[NSData dataWithContentsOfFile:[root stringByAppendingPathComponent:relative]];
    NSCAssert(scopeCipher.length>28 && [[NSString alloc] initWithData:scopeCipher encoding:NSUTF8StringEncoding]==nil,@"actual encrypted scope");
    FoundationResourceIdentityV3 *previous=a.current;
    a.current=[[FoundationResourceIdentityV3 alloc] initWithInstallation:installation appId:app environment:@"production" accountId:nil generation:generation+1];
    a.fence=[[FoundationResourceFenceV3 alloc] initWithInstallation:installation bootId:@"probe-boot" realmId:@"probe-realm" environment:@"production" generation:generation+1 revision:2];a.closed=generation;a.pins=@[previous,a.current];
    NSDictionary *begin=[owner beginCleanupForIdentity:previous fence:a.fence ticket:@"cleanup-ticket"];
    NSCAssert([begin[@"status"] isEqual:@"pending"] && a.confirmations==0,@"durable retiring is not physical done");
    NSDictionary *done=[owner completeCleanupForIdentity:previous fence:a.fence ticket:@"cleanup-ticket"];
    NSCAssert([done[@"status"] isEqual:@"completed"] && a.confirmations==1 && ![NSFileManager.defaultManager fileExistsAtPath:[root stringByAppendingPathComponent:relative]],@"physical unlink before proof");
    NSDictionary *pinned=[owner compactWithFence:a.fence];NSCAssert([pinned[@"retiredThrough"] unsignedLongLongValue]<generation,@"actual retained pin");
    a.pins=@[a.current];NSDictionary *compacted=[owner compactWithFence:a.fence];NSCAssert([compacted[@"retiredThrough"] unsignedLongLongValue]==generation && [compacted[@"liveRecords"] intValue]==0,@"retired compact");
    Report(@{@"passed":@YES,@"generation":@(generation),@"writes":@140,@"realEncryptedScope":@YES,@"keychainFloor":@YES,@"rootScopeWAL":@YES,@"nativeLease":@YES,@"CAS":@YES,@"boundedUUIDCache":@YES,@"physicalCleanup":@YES,@"retainedPins":@YES,@"genericBarrier":@YES,@"legacyCutover":@(legacyPerformed),@"fullSessionIntegration":@NO});
  } @catch(NSException *error) {Report(@{@"passed":@NO,@"error":error.name,@"reason":error.reason ?: @"",@"stack":error.callStackSymbols});}
}
@end
int main(int argc,char **argv){@autoreleasepool{return UIApplicationMain(argc,argv,nil,NSStringFromClass(StorageProbeApp.class));}}
