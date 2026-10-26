import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,copyFileSync,symlinkSync,lstatSync,existsSync,rmSync} from 'node:fs';
import {spawn,spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import path from 'node:path';
import {tmpdir} from 'node:os';

// Complete real module and real Foundation/NSBundle/POSIX persistence. UIKit
// screen/device values are explicit main-thread-asserting ports, not device proof.
test('actual iOS AppInfo persists identity across processes and fails closed on unsafe paths/protocols', {skip:process.platform!=='darwin'}, async () => {
 const root=process.cwd(),work=mkdtempSync(path.join(tmpdir(),'foundation-app-info-'));
 try{
  const native=path.join(root,'packages/foundation-native-app-info/ios');
  const react=path.join(work,'React'),ui=path.join(work,'UIKit');mkdirSync(react);mkdirSync(ui);
  writeFileSync(path.join(react,'RCTBridgeModule.h'),'#pragma once\n#import <Foundation/Foundation.h>\ntypedef void(^RCTPromiseResolveBlock)(id);\ntypedef void(^RCTPromiseRejectBlock)(NSString*,NSString*,NSError*);\n@protocol RCTBridgeModule<NSObject>\n@end\n#define RCT_EXPORT_MODULE(name)\n#define RCT_EXPORT_METHOD(method) - (void)method\n');
  writeFileSync(path.join(ui,'UIKit.h'),'#pragma once\n#import <Foundation/Foundation.h>\n#import <CoreGraphics/CoreGraphics.h>\n@interface UIScreen:NSObject\n+ (instancetype)mainScreen;\n@property(readonly) CGRect bounds;\n@property(readonly) CGFloat scale;\n@end\n@interface UIDevice:NSObject\n+ (instancetype)currentDevice;\n@property(readonly) NSString *systemVersion;\n@end\n');
  writeFileSync(path.join(work,'Search.h'),'#import <Foundation/Foundation.h>\nNSArray<NSString*> *AppInfoTestSearch(NSSearchPathDirectory,NSSearchPathDomainMask,BOOL);\n#define NSSearchPathForDirectoriesInDomains AppInfoTestSearch\n');
  const runner=path.join(work,'Runner.mm'),binary=path.join(work,'runner');
  writeFileSync(runner,String.raw`
#import "FoundationAppInfo.h"
#import <UIKit/UIKit.h>
#include <sys/file.h>
#include <fcntl.h>
#include <unistd.h>
#include <stdio.h>
@interface FoundationAppInfo(TestDeclarations)
- (void)getInfo:(NSDictionary*)input resolver:(RCTPromiseResolveBlock)resolve rejecter:(RCTPromiseRejectBlock)reject;
@end
NSArray<NSString*> *AppInfoTestSearch(NSSearchPathDirectory d,NSSearchPathDomainMask m,BOOL e){return @[@(getenv("APP_INFO_TEST_SUPPORT"))];}
static NSUInteger UIKitReads=0;
static void UIRequireMain(){if(!NSThread.isMainThread)@throw [NSException exceptionWithName:@"UIKitPortThread" reason:nil userInfo:nil];UIKitReads++;}
@implementation UIScreen
+ (instancetype)mainScreen{UIRequireMain();return [self new];}
- (CGRect)bounds{return CGRectMake(0,0,320,640);}
- (CGFloat)scale{return 3;}
@end
@implementation UIDevice
+ (instancetype)currentDevice{UIRequireMain();return [self new];}
- (NSString*)systemVersion{return @"sdk-ui-port-1";}
@end
static NSDictionary *Get(NSDictionary *input){
 NSObject *gate=[NSObject new];__block BOOL done=NO,onMain=NO;__block id result=nil;__block NSString *error=nil;
 dispatch_async(dispatch_get_global_queue(QOS_CLASS_DEFAULT,0),^{
  [[FoundationAppInfo new]getInfo:input resolver:^(id value){@synchronized(gate){result=value;onMain=NSThread.isMainThread;done=YES;}CFRunLoopStop(CFRunLoopGetMain());} rejecter:^(NSString*code,NSString*message,NSError*cause){@synchronized(gate){error=code;done=YES;}CFRunLoopStop(CFRunLoopGetMain());}];
 });
 for(;;){@synchronized(gate){if(done)break;}CFRunLoopRunInMode(kCFRunLoopDefaultMode,.05,true);}
 return @{@"info":result?:NSNull.null,@"error":error?:NSNull.null,@"resolvedOnMain":@(onMain),@"uiReads":@(UIKitReads)};
}
int main(int argc,char**argv){@autoreleasepool{
 NSString *action=@(argv[1]);
 if([action isEqual:@"hold"]){NSString *root=[@(getenv("APP_INFO_TEST_SUPPORT"))stringByAppendingPathComponent:@"foundation-app-info"];[NSFileManager.defaultManager createDirectoryAtPath:root withIntermediateDirectories:YES attributes:@{NSFilePosixPermissions:@0700}error:nil];int fd=open([[root stringByAppendingPathComponent:@"identity.lock"]fileSystemRepresentation],O_RDWR|O_CREAT,0600);if(fd<0||flock(fd,LOCK_EX)!=0)return 2;puts("held");fflush(stdout);getchar();close(fd);return 0;}
 NSDictionary *input=argc>2?[NSJSONSerialization JSONObjectWithData:[@(argv[2])dataUsingEncoding:NSUTF8StringEncoding]options:0 error:nil]:@{@"protocolVersion":@1};
 id result=[action isEqual:@"twice"]?@[Get(input),Get(input)]:Get(input);
 NSData *output=[NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingSortedKeys error:nil];puts([[NSString alloc]initWithData:output encoding:NSUTF8StringEncoding].UTF8String);return 0;
}}
`);
  const compiled=spawnSync('xcrun',['--sdk','macosx','clang++','-O2','-std=c++20','-fobjc-arc','-fblocks','-Wno-incompatible-pointer-types','-Wno-nullability-completeness','-include',path.join(work,'Search.h'),'-I',work,'-I',native,runner,path.join(native,'FoundationAppInfo.mm'),'-framework','Foundation','-framework','CoreGraphics','-o',binary],{encoding:'utf8'});assert.equal(compiled.status,0,compiled.stderr);
  function app(name,version='1.2.3',build='17'){
   const contents=path.join(work,name+'.app/Contents');mkdirSync(path.join(contents,'MacOS'),{recursive:true});const target=path.join(contents,'MacOS/runner');copyFileSync(binary,target);
   writeFileSync(path.join(contents,'Info.plist'),`<?xml version="1.0"?><plist version="1.0"><dict><key>CFBundleIdentifier</key><string>org.foundation.AppInfo.${name}</string><key>CFBundleExecutable</key><string>runner</string><key>CFBundlePackageType</key><string>APPL</string>${version?'<key>CFBundleShortVersionString</key><string>'+version+'</string>':''}<key>CFBundleVersion</key><string>${build}</string></dict></plist>`);return target;
  }
  const a=app('a'),b=app('b','9.0.0','3'),badBundle=app('missing-version','');
  const support=(name)=>{const p=path.join(work,'support-'+name);mkdirSync(p);return p;};
  function run(file,dir,action='get',input,timeout=6000){return spawnSync(file,[action,...(input===undefined?[]:[JSON.stringify(input)])],{encoding:'utf8',timeout,env:{...process.env,APP_INFO_TEST_SUPPORT:dir}});}
  const parse=(result)=>{assert.equal(result.error,undefined,result.error?.message);assert.equal(result.status,0,result.stderr);return JSON.parse(result.stdout);};
  const infoPath=(dir)=>path.join(dir,'foundation-app-info/installation.id');
  function checkInfo(value,id='a'){
   assert.equal(value.error,null);assert.equal(value.resolvedOnMain,true);assert.ok(value.uiReads>=2);
   const info=value.info;assert.equal(info.schemaVersion,1);assert.equal(info.appId,'org.foundation.AppInfo.'+id);assert.equal(info.platform,'ios');assert.equal(info.systemVersion,'sdk-ui-port-1');assert.equal(info.apiVersion,info.systemVersion);assert.match(info.installationId,/^[a-f0-9]{32}$/);assert.ok(info.language);assert.ok(info.timeZone);assert.deepEqual(info.screen,{width:320,height:640,scale:3});return info;
  }
  const stable=support('stable');const repeated=parse(run(a,stable,'twice'));const first=checkInfo(repeated[0]);assert.equal(checkInfo(repeated[1]).installationId,first.installationId);assert.equal(checkInfo(parse(run(a,stable))).installationId,first.installationId);assert.equal(first.hostVersion,'1.2.3');assert.equal(first.buildId,'17');assert.equal(readFileSync(infoPath(stable),'ascii'),first.installationId);assert.equal(lstatSync(infoPath(stable)).mode&0o777,0o600);assert.equal(lstatSync(path.dirname(infoPath(stable))).mode&0o777,0o700);
  const other=support('other');const second=checkInfo(parse(run(b,other)),'b');assert.equal(second.hostVersion,'9.0.0');assert.equal(second.buildId,'3');assert.notEqual(second.installationId,first.installationId);
  const concurrent=support('concurrent');const children=await Promise.all(Array.from({length:6},()=>new Promise((resolve,reject)=>{
   const child=spawn(a,['get'],{env:{...process.env,APP_INFO_TEST_SUPPORT:concurrent}});let stdout='',stderr='';child.stdout.on('data',c=>stdout+=c);child.stderr.on('data',c=>stderr+=c);child.once('error',reject);child.once('exit',code=>code===0?resolve(JSON.parse(stdout)):reject(Error(stderr)));
  })));assert.equal(new Set(children.map(value=>checkInfo(value).installationId)).size,1);
  for(const [name,input] of [['missing',{}],['boolean',{protocolVersion:true}],['version',{protocolVersion:2}],['extra',{protocolVersion:1,extra:1}]]){
   const dir=support(name);const value=parse(run(a,dir,'get',input));assert.equal(value.error,'E_UNSUPPORTED');assert.equal(value.uiReads,0);assert.equal(existsSync(path.dirname(infoPath(dir))),false);
  }
  const missing=support('missing-metadata');assert.equal(parse(run(badBundle,missing)).error,'E_APP_INFO');assert.match(readFileSync(infoPath(missing),'ascii'),/^[a-f0-9]{32}$/);
  for(const [name,data] of [['short','a'.repeat(31)],['long','a'.repeat(33)],['uppercase','A'.repeat(32)],['nonhex','g'.repeat(32)],['binary',Buffer.alloc(32,255)]]){
   const dir=support(name);mkdirSync(path.dirname(infoPath(dir)));writeFileSync(infoPath(dir),data);const before=readFileSync(infoPath(dir));assert.equal(parse(run(a,dir)).error,'E_APP_INFO');assert.deepEqual(readFileSync(infoPath(dir)),before);
  }
  for(const name of ['root-symlink','lock-symlink','id-symlink','lock-directory','id-directory','lock-fifo']){
   const dir=support(name),store=path.dirname(infoPath(dir)),outside=path.join(dir,'outside');mkdirSync(outside);const target=path.join(outside,'sentinel');writeFileSync(target,'unchanged');
   if(name==='root-symlink')symlinkSync(outside,store);else {mkdirSync(store);const file=path.join(store,name.startsWith('lock-')?'identity.lock':'installation.id');if(name.endsWith('symlink'))symlinkSync(target,file);else if(name.endsWith('directory'))mkdirSync(file);else assert.equal(spawnSync('mkfifo',[file]).status,0);}
   assert.equal(parse(run(a,dir)).error,'E_APP_INFO',name);assert.equal(readFileSync(target,'utf8'),'unchanged');
  }
  // Genuine other-process held flock exercises the production three-second bound.
  const locked=support('locked');const holder=spawn(a,['hold'],{env:{...process.env,APP_INFO_TEST_SUPPORT:locked},stdio:['pipe','pipe','pipe']});let errors='';holder.stderr.on('data',c=>errors+=c);const exit=new Promise(resolve=>holder.once('exit',resolve));
  try{
   await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('lock holder timeout')),4000);holder.stdout.on('data',c=>{if(c.toString().includes('held')){clearTimeout(timer);resolve();}});holder.once('error',reject);});
   const start=Date.now();assert.equal(parse(run(a,locked)).error,'E_APP_INFO');const elapsed=Date.now()-start;assert.ok(elapsed>=2500&&elapsed<5500,`flock bound ${elapsed}`);
  }finally{holder.stdin.end('\n');assert.equal(await exit,0,errors);}
  checkInfo(parse(run(a,locked)));
  // Bounded red before the confirmed FIFO defect is fixed; green must reject
  // promptly without deleting/replacing the hostile inode or minting an identity.
  const fifo=support('id-fifo');mkdirSync(path.dirname(infoPath(fifo)));assert.equal(spawnSync('mkfifo',[infoPath(fifo)]).status,0);const before=lstatSync(infoPath(fifo));const start=Date.now();const result=run(a,fifo,'get',undefined,1500);const elapsed=Date.now()-start;
  const reportDir=process.env.FOUNDATION_APP_INFO_REPORT_DIR;
  if(result.error?.code==='ETIMEDOUT'&&reportDir){writeFileSync(path.join(reportDir,'fifo-timeout-reproduction.json'),JSON.stringify({status:'CONFIRMED_DEFECT',expected:'E_APP_INFO without blocking or rewriting FIFO',actual:'ETIMEDOUT',timeoutMs:1500,elapsedMs:elapsed,sourceSHA256:createHash('sha256').update(readFileSync(path.join(native,'FoundationAppInfo.mm'))).digest('hex'),scope:'Actual module/OS FIFO open in SDK host process; UIKit is explicit port'},null,2)+'\n');}
  assert.equal(parse(result).error,'E_APP_INFO');const after=lstatSync(infoPath(fifo));assert.equal(after.isFIFO(),true);assert.equal(after.ino,before.ino);assert.ok(elapsed<1200);
  if(reportDir)writeFileSync(path.join(reportDir,'fifo-nonblocking-verification.json'),JSON.stringify({status:'PASSED',error:'E_APP_INFO',elapsedMs:elapsed,fifoInodeUnchanged:true,sourceSHA256:createHash('sha256').update(readFileSync(path.join(native,'FoundationAppInfo.mm'))).digest('hex')},null,2)+'\n');
 }finally{rmSync(work,{recursive:true,force:true});}
});
