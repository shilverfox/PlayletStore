import { legacyEquivalentIOSBoot } from "../../../../packages/foundation-native-boot/tests/source-locations.mjs";
import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync,mkdtempSync,mkdirSync,rmSync,existsSync,readdirSync} from 'node:fs';
import {spawnSync} from 'node:child_process';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
const enabled=process.platform==='darwin'&&process.env.FOUNDATION_IOS_RECOVERY_REASON_TESTS==='1';
const ROOT=process.cwd(),NATIVE=path.join(ROOT,'apps/mobile/ios/Boilerplate');let work,binary;
const hash=x=>createHash('sha256').update(x).digest('hex');
function run(p,args,opt={}){const r=spawnSync(p,args,{encoding:'utf8',timeout:60000,...opt});assert.equal(r.status,0,r.stderr||r.stdout||String(r.error));return r.stdout;}
function source(){return readFileSync(path.join(ROOT,'packages/foundation-native-boot/ios/FoundationBoot.mm'),'utf8');}
function presenter(){const s=source();return s.slice(s.indexOf('static NSDictionary *BootRecoveryPresentation'),s.indexOf('@implementation FoundationBootLedger'));}
function prepare(){if(work)return;work=mkdtempSync(path.join(tmpdir(),'b15-native-recovery-'));binary=path.join(work,'presentation');writeFileSync(path.join(work,'presentation.mm'),'#import <Foundation/Foundation.h>\n'+presenter()+'\nint main(int argc,char **argv){@autoreleasepool{NSData *b=[@(argv[1])dataUsingEncoding:NSUTF8StringEncoding];id input=[NSJSONSerialization JSONObjectWithData:b options:NSJSONReadingFragmentsAllowed error:nil];NSDictionary *result=BootRecoveryPresentation(input,atoi(argv[2])!=0);NSData *out=[NSJSONSerialization dataWithJSONObject:result options:NSJSONWritingSortedKeys error:nil];fwrite(out.bytes,1,out.length,stdout);}}\n');run('xcrun',['clang++','-std=c++20','-fobjc-arc','-framework','Foundation',path.join(work,'presentation.mm'),'-o',binary]);}
after(()=>{if(work)rmSync(work,{recursive:true,force:true});});
test('actual production native presentation maps only fixed reasons and cannot leak supplied material or authorize retry',{skip:!enabled},()=>{prepare();for(const input of [{reason:'incomplete-startup'},{reason:'storage-unavailable'},{reason:'normal'},{reason:'unknown-secret:/Users/private/account-key'},{reason:42},{reason:true},{reason:{}},{reason:[]},{reason:null},{},[],null])for(const retry of [false,true]){const r=JSON.parse(run(binary,[JSON.stringify(input),retry?'1':'0']));assert.equal(r.retryAvailable,retry);assert.equal(r.title,'Foundation Recovery');assert.ok(r.message.includes('Existing data is retained. Module startup is paused.'));assert.equal(r.message.includes('No RN modules executed'),false);assert.equal(JSON.stringify(r).includes('unknown-secret'),false);assert.equal(r.retryExplanation.includes('cannot be verified'),!retry);if(input?.reason==='incomplete-startup')assert.ok(r.message.includes('consecutive incomplete'));else if(input?.reason==='storage-unavailable')assert.ok(r.message.includes('state could not be verified'));else assert.ok(r.message.startsWith('Native startup is unavailable.'));}});
test('actual Boot core before/after is unchanged apart from added display API and AppDelegate forwards its real snapshot',{skip:!enabled},()=>{const before=JSON.parse(readFileSync('artifacts/p1-batch15b-ios-native-recovery-reason-r1/before-source.json','utf8'));const archived=run('tar',['-xOf','artifacts/p1-batch15b-ios-native-recovery-reason-r1/before-source.tgz','apps/mobile/ios/Boilerplate/FoundationBoot.mm']);const s=source(),legacy=legacyEquivalentIOSBoot(s);const without=legacy.replace(/\/\/ Presentation only\.[\s\S]*?(?=@implementation FoundationBootLedger)/,'');assert.equal(without.slice(0,without.indexOf('+ (UIViewController *)recoveryController')),archived.slice(0,archived.indexOf('+ (UIViewController *)recoveryController')));assert.equal(without.slice(without.indexOf('@implementation FoundationBoot {')),archived.slice(archived.indexOf('@implementation FoundationBoot {')));assert.equal(before.find(x=>x.path.endsWith('FoundationBoot.mm')).sha256,hash(Buffer.from(archived)));const app=readFileSync(path.join(NATIVE,'AppDelegade.swift'),'utf8');assert.ok(app.includes('FoundationBootLedger.recoveryController(snapshot: bootSnapshot, retry: {'));assert.ok(legacy.includes('BootRecoveryPresentation(snapshot,BootMemory!=nil)'));assert.ok(legacy.includes('button.enabled=[presentation[@"retryAvailable"]boolValue]'));assert.ok(legacy.includes('recoveryControllerWithRetry:(void (^)(void))retry {return [self recoveryControllerWithSnapshot:@{} retry:retry];}'));});
test('complete actual AppDelegate and all production Swift sources typecheck against real Simulator SDK and Pods for both architectures',{skip:!enabled,timeout:120000},t=>{prepare();mkdirSync(path.join(work,'module-cache'));writeFileSync(path.join(work,'module-cache/Session.modulevalidation'),'');const log=readFileSync('artifacts/p1-batch15b-ios-local-signed-release-r1/build.log','utf8');const lines=log.split('\n').filter(x=>x.trim().startsWith('builtin-SwiftDriver -- ')&&x.includes('/swiftc -module-name Boilerplate '));assert.equal(lines.length,2);const sdk=run('xcrun',['--sdk','iphonesimulator','--show-sdk-path']).trim();
const derived=path.join(ROOT,'artifacts/ios-derived');
const builds=path.join(derived,'Build/Intermediates.noindex/Boilerplate.build');
const prerequisite='requires shared iOS Simulator compiler response files; first run npm run ios:simulator:build';
assert.ok(existsSync(builds),prerequisite);
const configurations=readdirSync(builds).filter(name=>name.endsWith('-iphonesimulator')).sort((a,b)=>Number(b==='Release-iphonesimulator')-Number(a==='Release-iphonesimulator')||a.localeCompare(b));
const configuration=configurations.find(name=>['arm64','x86_64'].every(arch=>existsSync(path.join(builds,name,'Boilerplate.build/Objects-normal',arch,'Boilerplate.SwiftFileList'))));
assert.ok(configuration,prerequisite+' (both arm64 and x86_64 Boilerplate.SwiftFileList are required)');
const parse=path.join(work,'swift-arguments.py');writeFileSync(parse,String.raw`import shlex,json,sys,re,os
args=shlex.split(sys.stdin.read().strip());args=args[args.index('--')+1:];out=[];i=0
pairs={'-output-file-map','-emit-module-path','-index-store-path','-pch-output-dir','-const-gather-protocols-list','-emit-objc-header-path'}
flags={'-c','-incremental','-enable-batch-mode','-save-temps','-emit-dependencies','-emit-module','-serialize-diagnostics','-emit-const-values','-emit-objc-header','-emit-localized-strings'}
while i<len(args):
 x=args[i]
 x=re.sub(r'/[^\s]*?/artifacts/p1-batch15b-ios-local-signed-release-r1/DerivedData',sys.argv[2],x)
 x=x.replace('/Release-iphonesimulator/', '/'+sys.argv[4]+'/')
 if x=='-sdk':out.extend([x,sys.argv[3]]);i+=2;continue
 if x.startswith('@') and not os.path.isfile(x[1:]):raise RuntimeError('missing shared compiler response '+x+'; first run npm run ios:simulator:build')
 if x in pairs:i+=2;continue
 if x in flags:i+=1;continue
 if x in {'-module-cache-path','-clang-build-session-file'}:out.extend([x,sys.argv[1]+'/module-cache' if x=='-module-cache-path' else sys.argv[1]+'/module-cache/Session.modulevalidation']);i+=2;continue
 out.append(x);i+=1
out.append('-typecheck');print(json.dumps(out))
`);for(const line of lines){const args=JSON.parse(run('python3',[parse,work,derived,sdk,configuration],{input:line}));const stdout=run(args[0],args.slice(1));t.diagnostic(JSON.stringify({arch:args[args.indexOf('-target')+1],fullProductionSwiftSources:true,actualSDKAndPods:true,typecheckOnly:true,output:stdout.slice(0,100)}));}});
