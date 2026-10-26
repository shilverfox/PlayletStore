import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,symlinkSync,rmSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import path from 'node:path';
import {tmpdir} from 'node:os';

// Complete actual Objective-C Files implementation and host adapter, real
// Foundation/POSIX filesystem and process locks. Only RN declarations and the
// Application Support base are test ports; no simulated filesystem/lock oracle.
test('actual iOS Files preserves file/installer/lock semantics and frozen native debug policy', {skip:process.platform!=='darwin'}, async () => {
 const root=process.cwd(),work=mkdtempSync(path.join(tmpdir(),'foundation-native-files-'));
 try{
  const native=path.join(root,'packages/foundation-native-files/ios');
  const react=path.join(work,'React');mkdirSync(react);
  writeFileSync(path.join(react,'RCTBridgeModule.h'),'#pragma once\n#import <Foundation/Foundation.h>\ntypedef void(^RCTPromiseResolveBlock)(id);\ntypedef void(^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);\n@protocol RCTBridgeModule<NSObject>\n@end\n#define RCT_EXPORT_MODULE(name)\n#define RCT_REMAP_METHOD(name,method) - (void)method\n');
  writeFileSync(path.join(react,'RCTInvalidating.h'),'#pragma once\n@protocol RCTInvalidating\n- (void)invalidate;\n@end\n');
  symlinkSync(native,path.join(work,'FoundationNativeFiles'));
  writeFileSync(path.join(work,'TestSearch.h'),'#import <Foundation/Foundation.h>\nNSArray<NSString*> *FilesTestSearch(NSSearchPathDirectory,NSSearchPathDomainMask,BOOL);\n#define NSSearchPathForDirectoriesInDomains FilesTestSearch\n');
  const engine=readFileSync(path.join(native,'FoundationFiles.m'),'utf8');
  const declarations=[...engine.matchAll(/RCT_REMAP_METHOD\([^,]+,([\s\S]*?)\)\s*\{/g)].map(match=>'- (void)'+match[1]+';').join('\n');
  const runner=path.join(work,'Runner.m'),binary=path.join(work,'runner');
  writeFileSync(runner,'#import "FoundationFiles.h"\n@interface FoundationFiles(NativeTestDeclarations)\n'+declarations+'\n@end\n'+String.raw`
#import "FoundationFilesHostConfiguration.h"
#import "FoundationFilesHostAdapter.h"
#include <stdio.h>
#include <unistd.h>
NSArray<NSString*> *FilesTestSearch(NSSearchPathDirectory directory,NSSearchPathDomainMask mask,BOOL expand){return @[@(getenv("FILES_TEST_SUPPORT"))];}
#define CHECK(v) do{if(!(v)){fprintf(stderr,"check failed line %d\n",__LINE__);return 1;}}while(0)
#define RESET() do{code=nil;value=nil;}while(0)
static void Seed(NSString *root,NSString *relative,NSString *text){NSString *file=[root stringByAppendingPathComponent:relative];[NSFileManager.defaultManager createDirectoryAtPath:file.stringByDeletingLastPathComponent withIntermediateDirectories:YES attributes:nil error:nil];[text writeToFile:file atomically:YES encoding:NSUTF8StringEncoding error:nil];}
int main(int argc,char**argv){@autoreleasepool{
 NSString *mode=@(argv[1]);BOOL allow=[mode isEqual:@"allow"]||([mode isEqual:@"host"]&&strcmp(argv[2],"YES")==0);
 if([mode isEqual:@"host"])[FoundationFilesHostAdapter configure];
 else if([mode isEqual:@"allow"]||[mode isEqual:@"deny"])CHECK(FoundationFilesConfigureHost([[FoundationFilesHostConfiguration alloc]initWithAllowsDebugNamespaceCleanup:allow]));
 FoundationFiles *files=[FoundationFiles new];
 CHECK(FoundationFilesAcquireHostConfiguration().allowsDebugNamespaceCleanup==allow);
 CHECK(!FoundationFilesConfigureHost([[FoundationFilesHostConfiguration alloc]initWithAllowsDebugNamespaceCleanup:!allow]));
 if([mode isEqual:@"hold"]||[mode isEqual:@"contended"]||[mode isEqual:@"acquire"]){
  dispatch_semaphore_t done=dispatch_semaphore_create(0);__block NSString *token=nil,*error=nil;
  [files acquireModuleLock:@"module-shared" timeoutMs:[mode isEqual:@"contended"]?80:1000 resolver:^(id result){token=result;dispatch_semaphore_signal(done);} rejecter:^(NSString*c,NSString*m,NSError*e){error=c;dispatch_semaphore_signal(done);}];
  CHECK(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC))==0);
  if([mode isEqual:@"contended"]){CHECK(token==nil&&[error isEqual:@"E_LOCK"]);puts("contended PASS");}
  else {CHECK(token!=nil&&error==nil);if([mode isEqual:@"hold"]){puts("held");fflush(stdout);getchar();}[files invalidate];puts("lock PASS");}return 0;
 }
 NSString *support=@(getenv("FILES_TEST_SUPPORT")),*base=[support stringByAppendingPathComponent:@"foundation"];
 __block id value=nil;__block NSString *code=nil;
 RCTPromiseResolveBlock resolve=^(id result){value=result;};RCTPromiseRejectBlock reject=^(NSString*c,NSString*m,NSError*e){code=c;};
 [files readText:@"pointers/missing.json" resolver:resolve rejecter:reject];CHECK(value==NSNull.null&&code==nil);
 RESET();[files writeBase64:@"staging/data" value:@"YWJj" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files readBase64:@"staging/data" resolver:resolve rejecter:reject];CHECK(code==nil&&[value isEqual:@"YWJj"]);
 RESET();[files writeBase64:@"staging/data" value:@"ZA==" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files writeBase64:@"staging/invalid" value:@"!bad" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 NSString *oversized=[[NSMutableData dataWithLength:1048577]base64EncodedStringWithOptions:0];RESET();[files writeBase64:@"staging/oversized" value:oversized resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 Seed(support,@"foundation-session-v2/installation.secret",@"unchanged-native-secret");
 RESET();[files readBase64:@"../foundation-session-v2/installation.secret" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files writeBase64:@"../foundation-session-v2/installation.secret" value:@"YWJj" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 CHECK([[NSString stringWithContentsOfFile:[support stringByAppendingPathComponent:@"foundation-session-v2/installation.secret"]encoding:NSUTF8StringEncoding error:nil]isEqual:@"unchanged-native-secret"]);
 [NSFileManager.defaultManager createSymbolicLinkAtPath:[base stringByAppendingPathComponent:@"alias"]withDestinationPath:support error:nil];
 RESET();[files readText:@"alias/foundation-session-v2/installation.secret" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files writeTextAtomic:@"pointers/current.json" text:@"old" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files writeTextAtomic:@"pointers/current.json" text:@"new" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files readText:@"pointers/current.json" resolver:resolve rejecter:reject];CHECK(code==nil&&[value isEqual:@"new"]);
 RESET();[files writeTextAtomic:@"journals/install.json" text:@"journal" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files writeTextAtomic:@"journals/nested/install.json" text:@"invalid" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files mkdir:@"staging/install-a" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files writeTextAtomic:@"staging/install-a/signed-artifact.json" text:@"signed-metadata" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files moveDirectory:@"staging/install-a" destination:@"installed/module/version" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files fileUrl:@"installed/module/version/signed-artifact.json" resolver:resolve rejecter:reject];CHECK(code==nil&&[value hasPrefix:@"file://"]);
 RESET();[files fileUrl:@"staging/data" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files mkdir:@"staging/install-b" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files moveDirectory:@"staging/install-b" destination:@"installed/module/version" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]&&[NSFileManager.defaultManager fileExistsAtPath:[base stringByAppendingPathComponent:@"staging/install-b"]]);
 RESET();[files removeTree:@"installed/module/version" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files moveDirectory:@"installed/module/version" destination:@"quarantine/version" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files moveDirectory:@"quarantine/version" destination:@"installed/module/version" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files listChildren:@"installed/module" resolver:resolve rejecter:reject];CHECK(code==nil&&[value count]==1&&[value[0][@"name"]isEqual:@"version"]&&[value[0][@"isDirectory"]boolValue]);
 RESET();[files list:@"installed/module" resolver:resolve rejecter:reject];CHECK(code==nil&&[value count]==1&&[value[0][@"path"]isEqual:@"installed/module/version/signed-artifact.json"]);
 RESET();[files writeTextAtomic:@"staging/new-pointer" text:@"committed" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files commit:@"staging/new-pointer" destination:@"pointers/current.json" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files readText:@"pointers/current.json" resolver:resolve rejecter:reject];CHECK([value isEqual:@"committed"]);
 RESET();[files remove:@"staging/install-b" resolver:resolve rejecter:reject];CHECK([code isEqual:@"file"]);
 RESET();[files removeTree:@"staging/install-b" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files remove:@"staging/data" resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files freeBytesWithResolver:resolve rejecter:reject];CHECK(code==nil&&[value unsignedLongLongValue]>0);
 for(NSString *p in @[@"installed/debug/session/module/file",@"pointers/debug/session/module/current.json",@"installed/debug/session/other/file"])Seed(base,p,@"keep-or-clean");
 RESET();[files clearDebugNamespace:@"debug/session/module" resolver:resolve rejecter:reject];CHECK(allow?code==nil:[code isEqual:@"file"]);
 CHECK([NSFileManager.defaultManager fileExistsAtPath:[base stringByAppendingPathComponent:@"installed/debug/session/module/file"]]!=allow);
 CHECK([NSFileManager.defaultManager fileExistsAtPath:[base stringByAppendingPathComponent:@"pointers/debug/session/module/current.json"]]!=allow);
 CHECK([NSFileManager.defaultManager fileExistsAtPath:[base stringByAppendingPathComponent:@"installed/debug/session/other/file"]]);
 // Real async lock acquisition, release and invalidation, without a lock model.
 dispatch_semaphore_t done=dispatch_semaphore_create(0);__block id token=nil;code=nil;
 [files acquireModuleLock:@"module-local" timeoutMs:1000 resolver:^(id result){token=result;dispatch_semaphore_signal(done);} rejecter:^(NSString*c,NSString*m,NSError*e){code=c;dispatch_semaphore_signal(done);}];
 CHECK(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,3*NSEC_PER_SEC))==0&&token!=nil&&code==nil);
 RESET();[files releaseModuleLock:@"unknown-token" resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_LOCK"]);
 RESET();[files releaseModuleLock:token resolver:resolve rejecter:reject];CHECK(code==nil);
 RESET();[files releaseModuleLock:token resolver:resolve rejecter:reject];CHECK([code isEqual:@"E_LOCK"]);
 [files invalidate];done=dispatch_semaphore_create(0);token=nil;code=nil;
 [files acquireModuleLock:@"module-local" timeoutMs:1000 resolver:^(id result){token=result;dispatch_semaphore_signal(done);} rejecter:^(NSString*c,NSString*m,NSError*e){code=c;dispatch_semaphore_signal(done);}];
 CHECK(dispatch_semaphore_wait(done,dispatch_time(DISPATCH_TIME_NOW,NSEC_PER_SEC))==0&&token==nil&&[code isEqual:@"E_LOCK"]);
 puts("actual Files native filesystem PASS");return 0;
}}
`);
  const compile=spawnSync('xcrun',['--sdk','macosx','clang','-O2','-fobjc-arc','-fblocks','-Wno-incompatible-pointer-types','-Wno-nullability-completeness','-include',path.join(work,'TestSearch.h'),'-I',work,'-I',native,'-I',path.join(root,'apps/mobile/ios/Boilerplate'),runner,path.join(native,'FoundationFiles.m'),path.join(native,'FoundationFilesHostConfiguration.m'),path.join(root,'apps/mobile/ios/Boilerplate/FoundationFilesHostAdapter.m'),'-framework','Foundation','-o',binary],{encoding:'utf8'});
  assert.equal(compile.status,0,compile.stderr);
  function run(file,mode,name,expected='NO'){
   const support=path.join(work,'support-'+name);mkdirSync(support);
   const result=spawnSync(file,[mode,expected],{encoding:'utf8',timeout:10000,env:{...process.env,FILES_TEST_SUPPORT:support}});assert.equal(result.status,0,`${name}: ${result.stderr}`);assert.match(result.stdout,/PASS/);
  }
  for(const mode of ['default','allow','deny'])run(binary,mode,mode);
  for(const [name,flag,expected] of [['string-yes','<string>YES</string>','YES'],['string-no','<string>NO</string>','NO'],['boolean-true','<true/>','NO'],['missing','','NO']]){
   const app=path.join(work,name+'.app/Contents');mkdirSync(path.join(app,'MacOS'),{recursive:true});const target=path.join(app,'MacOS/runner');copyFileSync(binary,target);
   writeFileSync(path.join(app,'Info.plist'),`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.FilesPolicy.${name}</string><key>CFBundleExecutable</key><string>runner</string><key>CFBundlePackageType</key><string>APPL</string>${flag?'<key>FoundationInternalHost</key>'+flag:''}</dict></plist>`);
   run(target,'host',name,expected);
   if(name==='string-yes')run(target,'without-host-adapter','bundle-yes-default-denied');
  }
  const support=path.join(work,'process-locks');mkdirSync(support);
  const holder=spawn(binary,['hold'],{env:{...process.env,FILES_TEST_SUPPORT:support},stdio:['pipe','pipe','pipe']});
  let holderError='';holder.stderr.on('data',chunk=>holderError+=chunk);const exit=new Promise(resolve=>holder.once('exit',resolve));
  try{
   await new Promise((resolve,reject)=>{const timeout=setTimeout(()=>reject(Error('holder did not acquire real lock')),5000);holder.stdout.on('data',chunk=>{if(chunk.toString().includes('held')){clearTimeout(timeout);resolve();}});holder.once('error',reject);holder.once('exit',code=>{if(code!==null&&code!==0){clearTimeout(timeout);reject(Error(holderError));}});});
   const blocked=spawnSync(binary,['contended'],{encoding:'utf8',timeout:5000,env:{...process.env,FILES_TEST_SUPPORT:support}});assert.equal(blocked.status,0,blocked.stderr);assert.match(blocked.stdout,/contended PASS/);
  }finally{holder.stdin.end('\n');assert.equal(await exit,0,holderError);}
  const reopened=spawnSync(binary,['acquire'],{encoding:'utf8',timeout:5000,env:{...process.env,FILES_TEST_SUPPORT:support}});assert.equal(reopened.status,0,reopened.stderr);assert.match(reopened.stdout,/lock PASS/);
 }finally{rmSync(work,{recursive:true,force:true});}
});
