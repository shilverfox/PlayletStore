import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';

// Compile the complete actual Network/configuration implementation with Foundation
// SDK, a minimal RN declaration/event port and deterministic NSURLSession task port.
// No RN registration, real HTTP IO, device, Boot lock or OS Keychain is simulated
// as verified: the existing pure-policy/metadata suites cover their own scope.
test('actual iOS HTTP engine preserves native admission, fence callbacks and captured-object cancellation', {skip:process.platform!=='darwin'}, () => {
 const root=process.cwd(),work=mkdtempSync(path.join(tmpdir(),'foundation-native-http-'));
 try {
  const react=path.join(work,'React');mkdirSync(react);
  writeFileSync(path.join(react,'RCTBridgeModule.h'),`#pragma once
#import <Foundation/Foundation.h>
typedef void (^RCTPromiseResolveBlock)(id);
typedef void (^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);
@protocol RCTBridgeModule <NSObject>
@end
#define RCT_EXPORT_MODULE(name)
#define RCT_EXPORT_METHOD(method) - (void)method
`);
  writeFileSync(path.join(react,'RCTInvalidating.h'),'#pragma once\n@protocol RCTInvalidating\n- (void)invalidate;\n@end\n');
  writeFileSync(path.join(react,'RCTEventEmitter.h'),'#pragma once\n#import "RCTBridgeModule.h"\n@interface RCTEventEmitter:NSObject\n- (void)invalidate;\n- (void)sendEventWithName:(NSString*)name body:(id)body;\n@end\n');
  writeFileSync(path.join(work,'TestSearch.h'),'#import <Foundation/Foundation.h>\nNSArray<NSString*> *HTTPTestSearch(NSSearchPathDirectory,NSSearchPathDomainMask,BOOL);\n#define NSSearchPathForDirectoriesInDomains HTTPTestSearch\n');
  const file=path.join(work,'Runner.mm'),binary=path.join(work,'runner');
  const engine=readFileSync(path.join(root,'packages/foundation-native-http/ios/FoundationNetwork.mm'),'utf8');
  const bridgeDeclarations=[...engine.matchAll(/RCT_EXPORT_METHOD\(([\s\S]*?)\)\s*\{/g)].map(match=>'- (void)'+match[1]+';').join('\n');
  writeFileSync(file,'#import \"FoundationNetwork.h\"\n@interface FoundationNetwork (NativeTestBridgeDeclarations)\n'+bridgeDeclarations+'\n@end\n'+String.raw`
#import "FoundationNetwork.h"
#import "FoundationNetworkHostConfiguration.h"
#import "FoundationNetworkFenceGuard.h"
#import "FoundationNetworkOwnerSnapshot.h"
#include <stdio.h>
NSArray<NSString*> *HTTPTestSearch(NSSearchPathDirectory directory,NSSearchPathDomainMask mask,BOOL expand){return @[@(getenv("HTTP_TEST_SUPPORT"))];}
@implementation RCTEventEmitter
- (void)invalidate{}
- (void)sendEventWithName:(NSString*)name body:(id)body{}
@end
static BOOL GateActive=NO;
static BOOL RequireGate=NO;
@interface TaskPort:NSObject
@property NSString *taskDescription;
@property BOOL resumed,cancelled;
@property(strong) dispatch_semaphore_t uploadReady;
@end
@implementation TaskPort
- (void)resume{if(RequireGate&&!GateActive)abort();_resumed=YES;if(_uploadReady)dispatch_semaphore_signal(_uploadReady);}
- (void)cancel{_cancelled=YES;}
@end
@interface SessionPort:NSObject
@property NSURLRequest *request;
@property TaskPort *lastTask;
@property NSUInteger dispatched;
@property(strong) dispatch_semaphore_t uploadReady;
@property NSData *uploadBody;
@property NSString *uploadPath;
@property BOOL failDispatch;
@end
@implementation SessionPort
- (TaskPort*)dataTaskWithRequest:(NSURLRequest*)request{if(_failDispatch)@throw [NSException exceptionWithName:@"DispatchPortError" reason:nil userInfo:nil];_request=request;_lastTask=[TaskPort new];_dispatched++;return _lastTask;}
- (TaskPort*)uploadTaskWithRequest:(NSURLRequest*)request fromFile:(NSURL*)file{_request=request;_uploadPath=file.path;_uploadBody=[NSData dataWithContentsOfFile:file.path];_lastTask=[TaskPort new];_lastTask.uploadReady=_uploadReady;_dispatched++;return _lastTask;}
- (void)invalidateAndCancel{}
@end
static NSDictionary *Identity(){return @{@"installation":@"installation",@"appId":@"app",@"environment":@"production",@"accountId":@"account",@"generation":@1};}
static NSDictionary *Fence(){return @{@"installation":@"installation",@"bootId":@"boot",@"realmId":@"realm",@"environment":@"production",@"generation":@1,@"revision":@2};}
@interface Provider:NSObject<FoundationNetworkSessionFenceProvider>
@property NSMutableSet *retired;
@property BOOL stale;
@property NSUInteger entered,retirementEntered;
@property NSString *misuse;
@property(copy) id (^late)(void);
@end
@implementation Provider
- (id)invoke:(id(^)(void))work {
 if([_misuse isEqual:@"skip"])return NSNull.null;
 if([_misuse isEqual:@"throw"])@throw [NSException exceptionWithName:@"BrokenProvider" reason:nil userInfo:nil];
 if([_misuse isEqual:@"late"]){self.late=work;return NSNull.null;}
 if([_misuse isEqual:@"swallow"]){@try{return work();}@catch(NSException *error){return NSNull.null;}}
 if([_misuse isEqual:@"thread"]){dispatch_semaphore_t done=dispatch_semaphore_create(0);NSThread *thread=[[NSThread alloc]initWithBlock:^{work();dispatch_semaphore_signal(done);}];[thread start];dispatch_semaphore_wait(done,DISPATCH_TIME_FOREVER);return NSNull.null;}
 id result=work();if([_misuse isEqual:@"throw-after"])@throw [NSException exceptionWithName:@"BrokenProvider" reason:nil userInfo:nil];if([_misuse isEqual:@"repeat"])work();if([_misuse isEqual:@"once-and-late"])self.late=work;return result;
}
- (id)withNetworkFence:(NSDictionary*)identity fence:(NSDictionary*)fence authentication:(NSString*)authentication work:(id(^)(NSString*))work {
 _entered++;FNCheck(!_stale,@"E_STALE_FENCE");
 NSDictionary *state=@{@"fence":Fence(),@"accountId":@"account",@"phase":@"authenticated",@"cleanupPending":@NO,@"expiresAt":@1000};
 NSString *authorization=FNAuthorize(identity,fence,authentication,state,@{@"accessToken":@"native-only-token",@"expiresAt":@1000},_retired,@"app",1);
 return [self invoke:^id{GateActive=YES;@try{return work(authorization);}@finally{GateActive=NO;}}];
}
- (id)retireNetworkIdentity:(NSDictionary*)identity work:(id(^)(void))work {
 _retirementEntered++;[_retired addObject:FNIdentityKey(identity)];return [self invoke:^id{GateActive=YES;@try{return work();}@finally{GateActive=NO;}}];
}
@end
static NSMutableDictionary *Input(NSString *request){return [@{@"protocolVersion":@1,@"requestId":request,@"taskId":request,@"moduleId":@"module",@"sessionId":@"session",@"url":@"https://example.invalid/value",@"method":@"GET",@"headers":@{},@"maxResponseBytes":@1024}mutableCopy];}
#define CHECK(v) do{if(!(v)){fprintf(stderr,"check failed line %d\n",__LINE__);return 1;}}while(0)
int main(int argc,char**argv){@autoreleasepool{
 NSString *mode=@(argv[1]);BOOL configured=![mode isEqual:@"default"],internal=[mode isEqual:@"internal"];
 Provider *provider=[Provider new];provider.retired=[NSMutableSet new];
 if(configured)CHECK(FoundationNetworkConfigureHost([[FoundationNetworkHostConfiguration alloc]initWithTransportPolicy:internal?FoundationNetworkTransportInternalLoopback:FoundationNetworkTransportHTTPSOnly sessionFenceProvider:provider]));
 FoundationNetwork *network=[FoundationNetwork new];FoundationNetworkHostConfiguration *configuration=FoundationNetworkAcquireHostConfiguration();
 CHECK(!FoundationNetworkConfigureHost([[FoundationNetworkHostConfiguration alloc]initWithTransportPolicy:FoundationNetworkTransportInternalLoopback sessionFenceProvider:provider]));
 CHECK(configuration.transportPolicy==(internal?FoundationNetworkTransportInternalLoopback:FoundationNetworkTransportHTTPSOnly));
 CHECK(!FoundationNetworkAllowsSchemeHost(@"http",@"example.invalid",configuration.transportPolicy));
 CHECK(FoundationNetworkAllowsSchemeHost(@"http",@"localhost",configuration.transportPolicy)==internal);
 SessionPort *session=[SessionPort new];[(NSURLSession*)[network valueForKey:@"session"]invalidateAndCancel];[network setValue:session forKey:@"session"];
 __block NSString *code=nil;__block id value=nil;__block NSUInteger rejections=0;
 RCTPromiseResolveBlock resolve=^(id result){value=result;};
 RCTPromiseRejectBlock reject=^(NSString *error,NSString *message,NSError *cause){code=error;rejections++;};
 if([mode hasPrefix:@"misuse-"]){
  provider.misuse=[mode substringFromIndex:7];
  session.failDispatch=[provider.misuse isEqual:@"swallow"];
  NSMutableDictionary *request=Input(@"misuse");request[@"protocolVersion"]=@2;request[@"identity"]=Identity();request[@"fence"]=Fence();request[@"authentication"]=@"native-session";
  RequireGate=YES;[network requestFenced:request resolver:resolve rejecter:reject];
  CHECK([code isEqual:@"E_SESSION_UNAVAILABLE"]&&rejections==1&&value==nil);
  CHECK(session.dispatched==([@[@"repeat",@"throw-after"]containsObject:provider.misuse]?1:0));
  CHECK([[network valueForKey:@"tasks"]count]==0);
  if(session.dispatched)CHECK(session.lastTask.cancelled);
  if(provider.late){provider.late();CHECK(session.dispatched==0&&rejections==1&&value==nil);provider.late=nil;}
  code=nil;value=nil;rejections=0;
  if([provider.misuse isEqual:@"swallow"])provider.misuse=@"skip";
  [network retireIdentity:@{@"protocolVersion":@2,@"identity":Identity()} resolver:resolve rejecter:reject];
  CHECK([code isEqual:@"E_SESSION_UNAVAILABLE"]&&rejections==1&&value==nil);
  if(provider.late){provider.late();CHECK(rejections==1&&value==nil);provider.late=nil;}
  [network invalidate];puts("actual HTTP engine native ports PASS");return 0;
 }
 [network getCapabilities:@{@"protocolVersion":@2} resolver:resolve rejecter:reject];
 if(configured)CHECK(value!=nil&&code==nil);else CHECK([code isEqual:@"E_SESSION_UNAVAILABLE"]&&value==nil);
 // All direct v1 bridge entries must reject reserved native v2 markers, even NSNull.
 for(NSString *marker in @[@"nativeSession",@"identity",@"fence",@"authentication"]){
  NSMutableDictionary *input=Input(marker);input[marker]=NSNull.null;
  NSUInteger dispatched=session.dispatched;
  code=nil;[network request:input resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_INVALID_REQUEST"]);
  code=nil;[network download:input resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_INVALID_REQUEST"]);
  code=nil;[network upload:input resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_INVALID_REQUEST"]);
  CHECK(session.dispatched==dispatched);
 }
 // Existing v1 Authorization header behavior is retained, without a Session fence.
 NSMutableDictionary *legacy=Input(@"legacy");legacy[@"headers"]=@{@"Authorization":@"legacy-caller-token"};
 code=nil;[network request:legacy resolver:resolve rejecter:reject];CHECK(code==nil&&session.lastTask.resumed&&[[session.request valueForHTTPHeaderField:@"Authorization"]isEqual:@"legacy-caller-token"]);
 [network cancel:@{@"requestId":@"legacy",@"moduleId":@"module",@"sessionId":@"session"} resolver:resolve rejecter:reject];CHECK(session.lastTask.cancelled);
 NSMutableDictionary *fenced=Input(@"fenced");fenced[@"protocolVersion"]=@2;fenced[@"identity"]=Identity();fenced[@"fence"]=Fence();fenced[@"authentication"]=@"native-session";
 code=nil;value=nil;RequireGate=YES;NSUInteger before=session.dispatched;
 if(configured)provider.misuse=@"once-and-late";
 [network requestFenced:fenced resolver:resolve rejecter:reject];
 if(!configured){
  CHECK([code isEqual:@"E_SESSION_UNAVAILABLE"]&&session.dispatched==before);
  code=nil;[network retireIdentity:@{@"protocolVersion":@2,@"identity":Identity()} resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_SESSION_UNAVAILABLE"]);
 }else{
  CHECK(code==nil&&session.dispatched==before+1&&session.lastTask.resumed&&!GateActive);
  CHECK([[session.request valueForHTTPHeaderField:@"Authorization"]isEqual:@"Bearer native-only-token"]);
  CHECK(provider.late!=nil);provider.late();provider.late=nil;provider.misuse=nil;
  CHECK(session.dispatched==before+1&&code==nil&&value==nil);
  // Response publication is reauthorized; stale fence cannot publish a success.
  provider.stale=YES;
  NSHTTPURLResponse *response=[[NSHTTPURLResponse alloc]initWithURL:session.request.URL statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:@{}];
  [network URLSession:nil dataTask:(id)session.lastTask didReceiveResponse:response completionHandler:^(NSURLSessionResponseDisposition disposition){}];
  [network URLSession:nil dataTask:(id)session.lastTask didReceiveData:[@"ok" dataUsingEncoding:NSUTF8StringEncoding]];
  code=nil;value=nil;[network URLSession:nil task:(id)session.lastTask didCompleteWithError:nil];CHECK([code isEqual:@"E_STALE_FENCE"]&&value==nil&&provider.entered==2);
  provider.stale=NO;
  code=nil;[network retireIdentity:@{@"protocolVersion":@2,@"identity":Identity()} resolver:resolve rejecter:reject];CHECK(code==nil&&[value[@"status"]isEqual:@"retired"]&&provider.retirementEntered==1&&!GateActive);
  fenced[@"requestId"]=@"retired";fenced[@"taskId"]=@"retired";code=nil;before=session.dispatched;[network requestFenced:fenced resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_IDENTITY_RETIRED"]&&session.dispatched==before);
 }
 RequireGate=NO;
 // Actual download FD writes/fsync/link and upload snapshot/hash/multipart IO;
 // only NSURLSession transfer tasks are deterministic ports, not filesystem code.
 NSMutableDictionary *download=Input(@"download");download[@"destinationHandle"]=@"staging/result";download[@"expectedSize"]=@3;download[@"maxBytes"]=@1024;
 code=nil;value=nil;[network download:download resolver:resolve rejecter:reject];CHECK(code==nil&&session.lastTask.resumed);
 NSHTTPURLResponse *downloadResponse=[[NSHTTPURLResponse alloc]initWithURL:session.request.URL statusCode:200 HTTPVersion:@"HTTP/1.1" headerFields:@{}];
 [network URLSession:nil dataTask:(id)session.lastTask didReceiveResponse:downloadResponse completionHandler:^(NSURLSessionResponseDisposition disposition){}];
 [network URLSession:nil dataTask:(id)session.lastTask didReceiveData:[@"abc" dataUsingEncoding:NSUTF8StringEncoding]];
 [network URLSession:nil task:(id)session.lastTask didCompleteWithError:nil];
 NSString *hash=@"ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";
 NSString *downloadFile=[@(getenv("HTTP_TEST_SUPPORT"))stringByAppendingPathComponent:@"foundation/staging/result"];
 CHECK(code==nil&&[value[@"sha256"]isEqual:hash]&&[value[@"size"]isEqual:@3]&&[[NSData dataWithContentsOfFile:downloadFile]isEqual:[@"abc" dataUsingEncoding:NSUTF8StringEncoding]]);
 download[@"requestId"]=@"overwrite";download[@"taskId"]=@"overwrite";code=nil;[network download:download resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_FILE"]);
 download[@"requestId"]=@"traversal";download[@"taskId"]=@"traversal";download[@"destinationHandle"]=@"staging/../escape";code=nil;[network download:download resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_INVALID_REQUEST"]);
 for(NSString *kind in @[@"raw",@"multipart"]){
  NSString *requestId=[@"upload-" stringByAppendingString:kind];NSMutableDictionary *upload=Input(requestId);upload[@"sourceHandle"]=@"staging/result";upload[@"expectedSize"]=@3;upload[@"expectedSha256"]=hash;upload[@"maxBytes"]=@1024;upload[@"method"]=@"POST";upload[@"headers"]=@{@"Authorization":@"legacy-upload"};
  upload[@"body"]=[kind isEqual:@"raw"]?@{@"kind":kind,@"contentType":@"application/octet-stream"}:@{@"kind":kind,@"contentType":@"application/octet-stream",@"fieldName":@"file",@"fileName":@"result.bin",@"fields":@{@"note":@"test"}};
  session.uploadReady=dispatch_semaphore_create(0);code=nil;value=nil;[network upload:upload resolver:resolve rejecter:reject];
  CHECK(dispatch_semaphore_wait(session.uploadReady,dispatch_time(DISPATCH_TIME_NOW,5*NSEC_PER_SEC))==0&&code==nil&&session.lastTask.resumed);
  CHECK([[session.request valueForHTTPHeaderField:@"Authorization"]isEqual:@"legacy-upload"]&&session.uploadBody.length>=3);
  if([kind isEqual:@"raw"])CHECK([session.uploadBody isEqual:[@"abc" dataUsingEncoding:NSUTF8StringEncoding]]);
  else CHECK([[[NSString alloc]initWithData:session.uploadBody encoding:NSUTF8StringEncoding]containsString:@"filename=\"result.bin\""]);
  CHECK([NSFileManager.defaultManager fileExistsAtPath:session.uploadPath]);
  [network URLSession:nil dataTask:(id)session.lastTask didReceiveResponse:downloadResponse completionHandler:^(NSURLSessionResponseDisposition disposition){}];
  [network URLSession:nil dataTask:(id)session.lastTask didReceiveData:[@"ok" dataUsingEncoding:NSUTF8StringEncoding]];
  [network URLSession:nil task:(id)session.lastTask didCompleteWithError:nil];
  CHECK(code==nil&&[value[@"sha256"]isEqual:hash]&&[value[@"size"]isEqual:@3]&&![NSFileManager.defaultManager fileExistsAtPath:session.uploadPath]);
 }
 // Real task objects: a captured old object never settles/removes its replacement.
 Class taskClass=NSClassFromString(@"FoundationNetworkTask");id old=[taskClass new],replacement=[taskClass new];TaskPort *oldPort=[TaskPort new],*newPort=[TaskPort new];
 __block NSUInteger oldReject=0,newReject=0;
 for(id item in @[old,replacement]){[item setValue:@"same-request" forKey:@"requestId"];[item setValue:@"module" forKey:@"moduleId"];[item setValue:@"session" forKey:@"sessionId"];}
 [old setValue:oldPort forKey:@"task"];[replacement setValue:newPort forKey:@"task"];
 [old setValue:[^(NSString *c,NSString*m,NSError*e){oldReject++;} copy] forKey:@"reject"];[replacement setValue:[^(NSString*c,NSString*m,NSError*e){newReject++;}copy]forKey:@"reject"];
 NSMutableDictionary *tasks=[network valueForKey:@"tasks"];tasks[@"same-request"]=old;
 NSArray *captured=[network captureDebugOwnerCancellation:@[@{@"moduleId":@"module",@"sessionId":@"session"}]];CHECK(captured.count==1&&captured[0]==old);
 tasks[@"same-request"]=replacement;[network cancelCapturedDebugOwnerTasks:captured];
 CHECK(oldPort.cancelled&&!newPort.cancelled&&oldReject==1&&newReject==0&&tasks[@"same-request"]==replacement);
 [network cancelCapturedDebugOwnerTasks:captured];CHECK(oldReject==1&&tasks[@"same-request"]==replacement);
 [network invalidate];puts("actual HTTP engine native ports PASS");return 0;
}}
`);
  const native=path.join(root,'packages/foundation-native-http/ios');
  const compiled=spawnSync('xcrun',['--sdk','macosx','clang++','-O2','-std=c++20','-fobjc-arc','-fblocks','-Wno-objc-method-access','-Wno-incompatible-pointer-types','-Wno-nullability-completeness','-Wno-deprecated-declarations','-include',path.join(work,'TestSearch.h'),'-I',work,'-I',native,file,path.join(native,'FoundationNetwork.mm'),path.join(native,'FoundationNetworkHostConfiguration.mm'),'-framework','Foundation','-o',binary],{encoding:'utf8'});
  assert.equal(compiled.status,0,compiled.stderr);
  for(const mode of ['default','provider','internal','misuse-skip','misuse-thread','misuse-late','misuse-repeat','misuse-throw','misuse-throw-after','misuse-swallow']){
   const support=path.join(work,mode);mkdirSync(support);
   const run=spawnSync(binary,[mode],{encoding:'utf8',timeout:10000,env:{...process.env,HTTP_TEST_SUPPORT:support}});assert.equal(run.status,0,`${mode}: ${run.stderr}`);assert.match(run.stdout,/PASS/);
  }
 }finally{rmSync(work,{recursive:true,force:true});}
});
