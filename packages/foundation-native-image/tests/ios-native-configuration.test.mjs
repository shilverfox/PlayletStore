import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, readFileSync, writeFileSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

// Executes the real Foundation configuration implementation and extracted Image
// spec/current/setAccount bodies. Empty cache/task/view stand-ins avoid UIKit/RN;
// this proves native admission semantics, not decoding, RN loading or device IO.
test('iOS native configuration and legacy setAccount private admission fail closed', { skip: process.platform !== 'darwin' }, () => {
  const root = process.cwd();
  const work = mkdtempSync(path.join(tmpdir(), 'foundation-image-config-'));
  const source = readFileSync(path.join(root, 'packages/foundation-native-image/ios/FoundationImage.mm'), 'utf8');
  const body = (pattern, offset = 0) => {
    const match = pattern.exec(source.slice(offset));
    assert.ok(match, String(pattern));
    const start = offset + match.index, open = source.indexOf('{', start);
    let depth = 0, quote = null, escaped = false;
    for (let i = open; i < source.length; i++) {
      const c = source[i];
      if (quote) {
        if (escaped) escaped = false;
        else if (c === "\\") escaped = true;
        else if (c === quote) quote = null;
      } else if (c === '"' || c === "'") quote = c;
      else if (c === '{') depth++;
      else if (c === '}' && --depth === 0) return source.slice(start, i + 1);
    }
    throw Error('unterminated actual native body');
  };
  const helpers = ['FIHash', 'FIIdentity', 'FIInteger'].map(name =>
    body(new RegExp('static [^{;]+\\b' + name + '\\('))).join('\n');
  const store = source.indexOf('@implementation FIStore');
  const current = body(/- \(BOOL\)current:/, store);
  const spec = body(/- \(NSDictionary \*\)spec:/, store);
  const rawAccount = body(/RCT_EXPORT_METHOD\(setAccount\s*:/);
  const account = '- (void)setAccount:(NSDictionary*)input resolver:(void(^)(id))resolve rejecter:(void(^)(NSString*,NSString*,NSError*))reject ' + rawAccount.slice(rawAccount.indexOf('{'));
  const runner = `
#import <Foundation/Foundation.h>
#import <CommonCrypto/CommonDigest.h>
#import "FoundationImageHostConfiguration.h"
#include <math.h>
${helpers}
@interface FoundationImageLifecycleOwnerV3:NSObject
+ (BOOL)isManaged;
@end
@implementation FoundationImageLifecycleOwnerV3
+ (BOOL)isManaged {return NO;}
@end
static BOOL FIPrepared(id value) { abort(); }
static NSString *FIIdentityKey(id value) { abort(); }
@interface FoundationImageTokenView:NSObject
- (void)refresh;
@end
@implementation FoundationImageTokenView
- (void)refresh { abort(); }
@end
@interface FITask:NSObject
@property NSDictionary *spec;
@property NSURLSessionTask *task;
@end
@implementation FITask
@end
@interface FIEntry:NSObject
@property BOOL privateImage;
@end
@implementation FIEntry
@end
@interface FIStore:NSObject
@property NSString *app,*environment,*account;
@property uint64_t generation;
@property NSDictionary *selectedIdentity;
@property NSDictionary *tasks;
@property NSDictionary<NSString*, FIEntry*> *cache;
@property NSArray *views;
- (NSDictionary*)spec:(NSDictionary*)input request:(BOOL)request transportPolicy:(FoundationImageTransportPolicy)policy;
- (BOOL)current:(NSDictionary*)s;
- (BOOL)clearAccountDisk;
- (void)finish:(id)item code:(id)code value:(id)value;
- (void)forget:(id)key;
- (NSString*)file:(NSString*)handle;
@end
@implementation FIStore
${current}
${spec}
- (BOOL)clearAccountDisk{return YES;}
- (void)finish:(id)item code:(id)code value:(id)value{abort();}
- (void)forget:(id)key{abort();}
- (NSString*)file:(NSString*)handle{abort();}
@end
@interface FoundationImage:NSObject { @public FIStore *_store; }
@end
@implementation FoundationImage
${account}
@end
@interface Provider:NSObject<FoundationImageVerifiedInstallationProvider>
@property NSString *mode;
@end
@implementation Provider
- (NSData*)readExistingInstallationSecret {
 if([_mode isEqual:@"throw"])@throw [NSException exceptionWithName:@"test" reason:nil userInfo:nil];
 if([_mode isEqual:@"nil"])return nil;
 return [NSMutableData dataWithLength:[_mode isEqual:@"31"]?31:32];
}
@end
#define CHECK(value) do { if(!(value)) {fprintf(stderr,"check failed line %d\\n",__LINE__);return 1;} } while(0)
int main(int argc,char **argv){@autoreleasepool{
 NSString *mode=@(argv[1]); BOOL valid=[mode isEqual:@"32"]||[mode isEqual:@"internal"];
 if(![mode isEqual:@"default"]){Provider *provider=[Provider new];provider.mode=mode;
   CHECK(FoundationImageConfigureHost([[FoundationImageHostConfiguration alloc]initWithTransportPolicy:[mode isEqual:@"internal"]?FoundationImageTransportInternalLoopback:FoundationImageTransportHTTPSOnly installationProvider:provider]));
 }
 FoundationImageHostConfiguration *config=FoundationImageAcquireHostConfiguration();
 CHECK((FoundationImageReadExistingInstallationSecret().length==32)==valid);
 CHECK(!FoundationImageConfigureHost([[FoundationImageHostConfiguration alloc]initWithTransportPolicy:FoundationImageTransportInternalLoopback installationProvider:nil]));
 CHECK(FoundationImageAllowsSchemeHost(@"https",@"example.org",config.transportPolicy));
 CHECK(!FoundationImageAllowsSchemeHost(@"http",@"example.org",config.transportPolicy));
 CHECK(FoundationImageAllowsSchemeHost(@"http",@"localhost",config.transportPolicy)==[mode isEqual:@"internal"]);
 FIStore *store=[FIStore new];store.tasks=@{};store.cache=@{};store.views=@[];
 FoundationImage *image=[FoundationImage new];image->_store=store;__block BOOL rejected=NO;
 [image setAccount:@{@"appId":@"app",@"environment":@"prod",@"accountId":@"account",@"generation":@1} resolver:^(id value){} rejecter:^(NSString *code,NSString *message,NSError *error){rejected=YES;}];
 CHECK(!rejected && [store.account isEqual:@"account"] && store.generation==1 && !store.selectedIdentity);
 NSMutableDictionary *input=[@{@"protocolVersion":@1,@"moduleId":@"module",@"sessionId":@"session",@"requestId":@"request",@"appId":@"app",@"environment":@"prod",@"accountId":@"account",@"accountGeneration":@1,@"privacy":@"private",@"width":@16,@"height":@16,@"source":@{@"kind":@"remote",@"uri":@"https://example.org/image.png",@"authorizationIdentity":@"auth"}}mutableCopy];
 CHECK(([store spec:input request:YES transportPolicy:config.transportPolicy]!=nil)==valid);
 input[@"privacy"]=@"public";input[@"source"]=@{@"kind":@"remote",@"uri":@"https://example.org/image.png"};
 CHECK([store spec:input request:YES transportPolicy:config.transportPolicy]!=nil);
 input[@"source"]=@{@"kind":@"remote",@"uri":@"http://localhost/image.png"};
 CHECK(([store spec:input request:YES transportPolicy:config.transportPolicy]!=nil)==[mode isEqual:@"internal"]);
 puts("native config + actual legacy setAccount/spec/current PASS");return 0;
}}
`;
  try {
    const file = path.join(work, 'runner.mm'); const binary = path.join(work, 'runner');
    writeFileSync(file, runner);
    const native = path.join(root, 'packages/foundation-native-image/ios');
    const compile = spawnSync('xcrun', ['--sdk', 'macosx', 'clang++', '-std=c++20', '-fobjc-arc', '-fblocks', '-Wno-nullability-completeness', '-Wno-objc-method-access', '-Wno-incompatible-pointer-types', '-I', native, file, path.join(native, 'FoundationImageHostConfiguration.mm'), '-framework', 'Foundation', '-o', binary], {encoding:'utf8'});
    assert.equal(compile.status, 0, compile.stderr);
    for (const mode of ['default', 'nil', 'throw', '31', '32', 'internal']) {
      const run = spawnSync(binary, [mode], {encoding:'utf8'});
      assert.equal(run.status, 0, `${mode}: ${run.stderr}`);
      assert.match(run.stdout, /PASS/);
    }
  } finally {rmSync(work, {recursive:true,force:true});}
});

test('existing iOS native host provider reads only an existing regular 32-byte installation secret', {skip:process.platform !== 'darwin'}, () => {
  const root=process.cwd(),work=mkdtempSync(path.join(tmpdir(),'foundation-image-provider-'));
  try {
    const include=path.join(work,'include');mkdirSync(include);
    symlinkSync(path.join(root,'packages/foundation-native-image/ios'),path.join(include,'FoundationNativeImage'));
    symlinkSync(path.join(root,'packages/foundation-native-storage/ios'),path.join(include,'FoundationNativeStorage'));
    writeFileSync(path.join(work,'search.h'),'#import <Foundation/Foundation.h>\nNSArray<NSString*> *ImageProviderTestSearch(NSSearchPathDirectory,NSSearchPathDomainMask,BOOL);\n#define NSSearchPathForDirectoriesInDomains ImageProviderTestSearch\n');
    writeFileSync(path.join(work,'runner.mm'), `
#import <Foundation/Foundation.h>
#import "FoundationImageHostAdapter.h"
#import <FoundationNativeImage/FoundationImageHostConfiguration.h>
NSArray<NSString*> *ImageProviderTestSearch(NSSearchPathDirectory d,NSSearchPathDomainMask m,BOOL e){return @[@(getenv("IMAGE_TEST_SUPPORT"))];}
int main(int argc,char **argv){@autoreleasepool{
 [FoundationImageHostAdapter configure];
 BOOL expected=strcmp(argv[1],"32")==0;
 if((FoundationImageReadExistingInstallationSecret().length==32)!=expected)return 1;
 if(FoundationImageAcquireHostConfiguration().transportPolicy!=FoundationImageTransportHTTPSOnly)return 2;
 return 0;
}}
`);
    const binary=path.join(work,'runner');
    const compile=spawnSync('xcrun',['--sdk','macosx','clang++','-std=c++20','-fobjc-arc','-fblocks','-DFOUNDATION_PRODUCTION=1','-include',path.join(work,'search.h'),'-I',include,'-I',path.join(root,'apps/mobile/ios/Boilerplate'),path.join(work,'runner.mm'),path.join(root,'apps/mobile/ios/Boilerplate/FoundationImageHostAdapter.mm'),path.join(root,'packages/foundation-native-image/ios/FoundationImageHostConfiguration.mm'),'-framework','Foundation','-framework','Security','-o',binary],{encoding:'utf8'});
    assert.equal(compile.status,0,compile.stderr);
    for(const mode of ['missing','31','32','file-symlink','root-symlink']){
      const support=path.join(work,mode);mkdirSync(support);
      const session=path.join(support,'foundation-session-v2');
      if(mode!=='missing'){
        const actual=mode==='root-symlink'?path.join(support,'other'):session;mkdirSync(actual);
        if(mode==='root-symlink')symlinkSync(actual,session);
        if(mode==='file-symlink'){const alternate=path.join(support,'secret');writeFileSync(alternate,Buffer.alloc(32));symlinkSync(alternate,path.join(session,'installation.secret'));}
        else writeFileSync(path.join(actual,'installation.secret'),Buffer.alloc(mode==='31'?31:32));
      }
      const run=spawnSync(binary,[mode],{encoding:'utf8',env:{...process.env,IMAGE_TEST_SUPPORT:support},timeout:5000});
      assert.equal(run.status,0,`${mode}: ${run.stderr}`);
      if(mode==='missing')assert.equal(existsSync(session),false,'provider must not create missing storage');
    }
  }finally{rmSync(work,{recursive:true,force:true});}
});
